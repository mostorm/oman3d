import {
  STYLE_URL, DEM_TILES, DEM_RAW, SAT_TILES, NIGHT_TILES, HOME, INTRO, BEFORE_LABELS, LAYER_DEFAULTS, YEARS, OPERATORS, RELIEF,
  CLOSE_UP, BUILDINGS_MINZOOM, RTL_PLUGIN, TERRAIN,
} from './config.js';
import { loadData, wilayatAt, bearing } from './data.js';
import { buildLayers, tooltip, zOf, scales } from './layers.js';
import { pickNear, buildModelSets } from './lod.js';
import * as UI from './ui.js';
import { pathTimestamps, distM, arcPath, ringArea, hex2rgb, clamp, pointInGeom, metersPerPixel, offsetM } from './util.js';
import { runTour, stopTour, isTouring } from './tour.js';
import { initCamera, fly as flyCamera, startOrbit, stopOrbit, isOrbiting, cameraBusy } from './camera.js';
import { lookMesh } from './dclooks.js';
import {
  resolveBuildings, addBuildingLayers, removeBuildingLayers, buildingFromFeature, highlightBuilding, colorExpr, BLD_LAYERS,
  setBuildingArchive, countBuildings,
} from './buildings.js';

const state = {
  view: 'models',
  color: 'operator',
  year: YEARS[YEARS.length - 1],
  yi: YEARS.length - 1,
  ops: new Set(OPERATORS.map((o) => o.mnc)),
  techs: new Set([0, 1, 2, 3]),
  layers: { ...LAYER_DEFAULTS },
  relief: 'desert',
  exag: 1.6,
  zoom: INTRO.zoom,
  lat: INTRO.center[1],
  pitch: INTRO.pitch,
  selected: null,
  visible: [],
  solo: null,       // show only this layer group
  focus: null,      // area whose contents are highlighted (everything else dimmed)
  mdl: null,        // 3D model sets (see lod.js)
  zVer: 0,          // bumps when elevations are refined from the rendered terrain
  bld: null,        // buildings source: { url, release } of the Overture PMTiles, or null = OSM fallback
  bldMode: 'height', // building colours: 'height' | 'source'
  // anything clicked on the map (deck.gl objects); flies into its 3D close-up when "fly" is on
  onSelect: (sel) => {
    if (isTouring()) stopTour();
    app.select(sel, state.layers.fly ? 'auto' : false);
    return true;
  },
};

const app = {
  state, D: null, map: null, overlay: null,
  setView(v) { state.view = v; refreshLOD(true); UI.renderLegend(); },
  setColor(v) { state.color = v; UI.renderLegend(); },
  toggleOp(mnc, on) { on ? state.ops.add(mnc) : state.ops.delete(mnc); recomputeVisible(); },
  toggleTech(k, on) { on ? state.techs.add(k) : state.techs.delete(k); recomputeVisible(); },
  toggleLayer, setExag, setYear, select, selectWilayat, selectGov, flyTo, home, loadCells,
  setSolo, setRelief, setFocusOnly, fitDCs, fitCables, fitBox, areaContents,
  closeUp, orbit, setBuildingMode,
  showInsights() { select({ kind: 'insights' }); },
  tour() { runTour(app); },
};
window.oman3d = app; // handy for debugging in the console
try { const f = localStorage.getItem('oman3d.fly'); if (f != null) state.layers.fly = f === '1'; } catch { /* storage blocked */ }

let cellsPromise = null;
function loadCells() {
  cellsPromise ??= fetch('data/cells.json').then((r) => r.json()).then((d) => d.sites);
  return cellsPromise;
}

/* ============================================================== boot */
init().catch((err) => {
  console.error(err);
  UI.showLoaderError(err.message || String(err));
});

async function init() {
  UI.setLoader('Fetching basemap style…', 0.05);
  // shape Arabic labels (wilayat and governorate names) right-to-left; loaded the first time one appears
  try {
    if (maplibregl.getRTLTextPluginStatus?.() === 'unavailable') {
      Promise.resolve(maplibregl.setRTLTextPlugin(RTL_PLUGIN, true)).catch((err) => console.warn('RTL text plugin failed', err));
    }
  } catch (err) { console.warn('RTL text plugin failed', err); }
  registerDemProtocol();
  const pmProto = window.pmtiles ? new pmtiles.Protocol() : null;
  if (pmProto) maplibregl.addProtocol('pmtiles', pmProto.tile);
  const bldPromise = resolveBuildings().catch(() => null);
  const terrainPromise = chooseTerrain();
  const stylePromise = fetch(STYLE_URL).then((r) => r.json()).then(patchStyle);
  const dataPromise = loadData(UI.setLoader);
  state.dem = await terrainPromise;
  const D = await dataPromise;
  app.D = D;
  prepCables(D);
  // data-centre / landing-station elevations (sampled from the same terrain tiles) – fetched while the map boots
  const dcElevations = Promise.all([
    ...D.dcs.map(async (d) => { d.ele = await sampleElevation(d.lon, d.lat).catch(() => 0); }),
    ...D.landingPointsOman.map(async (l) => { l.ele = await sampleElevation(l.coord[0], l.coord[1]).catch(() => 0); }),
  ]);
  const style = await stylePromise;
  state.bld = await bldPromise;
  if (pmProto && state.bld?.url) {
    // one archive object for the map and the building counts, so they share its directory cache
    const archive = new pmtiles.PMTiles(state.bld.url);
    pmProto.add(archive);
    setBuildingArchive(archive);
  }
  UI.setLoader('Raising terrain…', 0.6);

  // camera lives in the URL hash (#zoom/lat/lon/bearing/pitch); ?site=ID deep-links a tower
  // (a hash still holding the intro camera means the intro never finished: play it again)
  const introHash = `#${INTRO.zoom}/${INTRO.center[1]}/${INTRO.center[0]}`;
  const hadHash = /^#\d/.test(location.hash) && !location.hash.startsWith(introHash);
  const deepSite = new URLSearchParams(location.search).get('site');
  const map = new maplibregl.Map({
    container: 'map', style, hash: true,
    center: INTRO.center, zoom: INTRO.zoom, pitch: INTRO.pitch, bearing: INTRO.bearing,
    maxPitch: 82, antialias: true, attributionControl: false, fadeDuration: 200,
  });
  app.map = map;
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  // terrain tiles occasionally fail to download (S3 resets); MapLibre retries, so keep the console quiet
  map.on('error', (e) => {
    const msg = String(e?.error?.message || e?.error || '');
    if (/^dem/.test(e?.sourceId || '') && /fetch|abort|DEM \d/i.test(msg)) return;
    if (e?.sourceId === 'ovt') {
      // the Overture release itself is unreachable → OpenStreetMap buildings; single tiles just retry
      if (!e.tile) { console.warn('Overture buildings unavailable, using OpenStreetMap buildings', e.error); setTimeout(useOsmBuildings, 0); }
      return;
    }
    console.error(e?.error || e);
  });
  map.addControl(new maplibregl.AttributionControl({
    compact: true,
    customAttribution: 'Towers: OpenCelliD (CC BY-SA 4.0) via UN Geoportal · Cables © TeleGeography · Boundaries: geoBoundaries · GeoNames · Night lights: NASA Black Marble',
  }), 'bottom-right');

  // 'style.load' (not 'load') so we don't wait for every world tile before showing the scene
  await new Promise((res) => (map.isStyleLoaded() ? res() : map.once('style.load', res)));
  UI.setLoader(`Placing ${D.sites.length.toLocaleString()} towers on the terrain…`, 0.75);
  addNativeLayers(map, D);
  await dcElevations;
  prepLinks(D);
  recomputeZ();
  recomputeVisible();

  const lighting = new deck.LightingEffect({
    ambient: new deck.AmbientLight({ color: [255, 255, 255], intensity: 1.15 }),
    key: new deck.DirectionalLight({ color: [255, 240, 225], intensity: 1.5, direction: [-1, -3, -2.2] }),
    fill: new deck.DirectionalLight({ color: [120, 160, 255], intensity: 0.65, direction: [2, 1.5, -1] }),
  });
  const overlay = new deck.MapboxOverlay({
    interleaved: true,
    layers: [],
    effects: [lighting],
    pickingRadius: 6,
    getTooltip: (info) => tooltip(info, D, state),
    onClick: (info) => {
      if (info.picked) return;
      const fly = state.layers.fly ? 'auto' : false;
      const bf = buildingAt([info.x, info.y]);
      if (bf) {
        if (isTouring()) stopTour();
        select(buildingFromFeature(bf, map.unproject([info.x, info.y])), fly);
        return;
      }
      const sel = state.selected;
      // first click on empty map closes an open object panel
      if (sel && !['wil', 'gov', 'insights'].includes(sel.kind)) { select(null); return; }
      const f = state.layers.boundaries && map.queryRenderedFeatures([info.x, info.y], { layers: ['wil-fill'] })[0];
      if (f) { if (isTouring()) stopTour(); selectWilayat(f.properties.wi, fly); }
      else if (sel) select(null);
    },
  });
  map.addControl(overlay);
  app.overlay = overlay;
  initCamera(map, { orbitChanged: (on) => UI.setOrbiting(on) });

  UI.initUI(app);
  wireMapHover(map);
  wireKeys();
  wireLOD(map);

  // animation loop
  const t0 = performance.now();
  state.project = (lngLat) => map.project(lngLat);
  const frame = (now) => {
    state.zoom = map.getZoom();
    state.lat = map.getCenter().lat;
    state.pitch = map.getPitch();
    overlay.setProps({ layers: buildLayers(D, state, (now - t0) / 1000) });
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  UI.setLoader('Ready', 1);
  setTimeout(() => {
    UI.hideLoader();
    const target = deepSite && D.sites.find((x) => x.id.toUpperCase() === deepSite.toUpperCase());
    if (target) select({ kind: 'site', i: target.i }, true);
    else if (!hadHash) {
      const calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      fly({ ...HOME, duration: calm ? 0 : 5200, curve: 1.3, offset: viewOffset(false) });
    }
  }, 450);
}

/* ============================================================== terrain protocol */
// AWS Terrarium tiles include bathymetry; flatten everything below sea level to 0 m so
// the sea stays a flat surface and the coastline reads cleanly under exaggeration.
function registerDemProtocol() {
  maplibregl.addProtocol('demclamp', async (params, abortController) => {
    const url = params.url.replace('demclamp://', 'https://');
    const res = await fetch(url, { signal: abortController.signal });
    if (!res.ok) throw new Error(`DEM ${res.status}`);
    const bmp = await createImageBitmap(await res.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    const cv = new OffscreenCanvas(bmp.width, bmp.height);
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    const img = ctx.getImageData(0, 0, bmp.width, bmp.height);
    const px = img.data;
    for (let i = 0; i < px.length; i += 4) if (px[i] < 128) { px[i] = 128; px[i + 1] = 0; px[i + 2] = 0; }
    ctx.putImageData(img, 0, 0);
    const out = await cv.convertToBlob({ type: 'image/png' });
    return { data: await out.arrayBuffer() };
  });
}

/**
 * Which elevation tiles to draw the terrain with: Mapterhorn (Copernicus) if it answers,
 * otherwise the AWS tiles. One small tile over Oman decides.
 */
async function chooseTerrain() {
  const aws = { kind: 'aws', tiles: DEM_TILES, tileSize: 256, maxzoom: 14, sample: DEM_RAW.replace('{z}/{x}/{y}', '{key}'),
    attribution: 'Terrain: AWS Terrain Tiles (Mapzen · SRTM · GMTED · ETOPO1)' };
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 5000);
    const r = await fetch(TERRAIN.tiles.replace('{z}/{x}/{y}', '5/21/13'), { signal: ctl.signal });
    clearTimeout(t);
    if (r.ok) return { kind: 'mapterhorn', ...TERRAIN, sample: TERRAIN.tiles.replace('{z}/{x}/{y}', '{key}') };
  } catch { /* fall through */ }
  console.warn('Mapterhorn terrain unavailable, using AWS Terrain Tiles');
  return aws;
}

const tileCache = new Map();
/** Ground elevation (m, unexaggerated) at a point, from the same elevation tiles as the terrain. */
async function sampleElevation(lon, lat, z = 11) {
  const n = 2 ** z;
  const x = ((lon + 180) / 360) * n;
  const lr = (lat * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n;
  const key = `${z}/${Math.floor(x)}/${Math.floor(y)}`;
  if (!tileCache.has(key)) {
    tileCache.set(key, (async () => {
      const r = await fetch((state.dem?.sample || DEM_RAW.replace('{z}/{x}/{y}', '{key}')).replace('{key}', key));
      if (!r.ok) throw new Error(`elevation tile ${key}: ${r.status}`);
      const bmp = await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
      const cv = new OffscreenCanvas(bmp.width, bmp.height);
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      return ctx.getImageData(0, 0, bmp.width, bmp.height);
    })());
  }
  const img = await tileCache.get(key);
  const px = Math.min(img.width - 1, Math.floor((x % 1) * img.width));
  const py = Math.min(img.height - 1, Math.floor((y % 1) * img.height));
  const o = (py * img.width + px) * 4;
  const e = img.data[o] * 256 + img.data[o + 1] + img.data[o + 2] / 256 - 32768;
  return Math.max(0, e);
}

/* ============================================================== style + native layers */
function patchStyle(style) {
  const set = (id, prop, v) => { const l = style.layers.find((x) => x.id === id); if (l) { l.paint = l.paint || {}; l.paint[prop] = v; } };
  set('background', 'background-color', '#060a14');
  set('water', 'fill-color', '#08142a');
  set('water_shadow', 'fill-color', '#08142a');
  set('landcover', 'fill-color', '#0a0f1c');
  set('landuse', 'fill-color', '#0b1120');
  set('landuse_residential', 'fill-color', '#0d1424');
  set('boundary_country_outline', 'line-color', '#1b2847');
  set('boundary_country_inner', 'line-color', '#3a4e7d');
  for (const l of style.layers) {
    if (l.id === 'building' || l.id === 'building-top') l.layout = { ...(l.layout || {}), visibility: 'none' };
    if (l.type === 'symbol' && l.paint && l.id.startsWith('place_')) {
      l.paint['text-color'] = l.id.includes('country') ? '#9fb3dd' : '#b9c6e6';
      l.paint['text-halo-color'] = 'rgba(4,7,16,0.9)';
    }
  }
  return style;
}

const vis = (v) => (v ? 'visible' : 'none');
const reliefColor = (key, part) => ['interpolate', ['linear'], ['elevation'], ...RELIEF[key][part]];
// Multidirectional hillshade (MapLibre 5): four lights from the west through the north give crisp,
// natural relief without the washed-out lee slopes of a single light.
const LIGHTS = [270, 315, 350, 30];
const multi = (shadow, highlight, altitude = 40) => ({
  'hillshade-method': 'multidirectional',
  'hillshade-illumination-direction': LIGHTS,
  'hillshade-illumination-altitude': LIGHTS.map(() => altitude),
  'hillshade-shadow-color': LIGHTS.map(() => shadow),
  'hillshade-highlight-color': LIGHTS.map(() => highlight),
});
// (the four lights add up, so highlights stay translucent or the slopes wash out)
const HILLSHADE = {
  plain: { ...multi('rgba(0,2,12,0.95)', 'rgba(79,116,189,0.55)'), 'hillshade-exaggeration': 0.55, 'hillshade-accent-color': '#0c1830' },
  relief: { ...multi('rgba(20,13,7,0.92)', 'rgba(255,244,226,0.38)'), 'hillshade-exaggeration': 0.48, 'hillshade-accent-color': '#2a2118' },
  sat: { 'hillshade-exaggeration': 0.3 },
};

function addNativeLayers(map, D) {
  const T = state.dem;
  const dem = { type: 'raster-dem', tiles: [T.tiles], tileSize: T.tileSize, encoding: 'terrarium', maxzoom: T.maxzoom };
  map.addSource('dem', { ...dem, attribution: T.attribution });
  map.addSource('dem-hs', dem); // separate copy for hillshade + land colours (MapLibre advises not sharing the terrain source)
  // unclamped copy for the colour relief, so the sea floor gets bathymetric colours
  map.addSource('dem-raw', { type: 'raster-dem', tiles: [DEM_RAW], tileSize: 256, encoding: 'terrarium', maxzoom: 12 });
  map.addSource('sat', { type: 'raster', tiles: [SAT_TILES], tileSize: 256, maxzoom: 19, attribution: 'Imagery © Esri, Maxar, Earthstar Geographics' });
  map.addSource('night', { type: 'raster', tiles: [NIGHT_TILES], tileSize: 256, maxzoom: 8, attribution: 'Night lights: NASA Earth Observatory / GIBS (VIIRS Black Marble 2016)' });
  const L = state.layers;

  // terrain colours: sea depth from the raw DEM, land from the sea-clamped DEM (see config.RELIEF)
  map.addLayer({ id: 'relief-sea', type: 'color-relief', source: 'dem-raw', layout: { visibility: vis(L.relief) },
    paint: { 'color-relief-color': reliefColor(state.relief, 'sea'), 'color-relief-opacity': RELIEF[state.relief].opacity } }, BEFORE_LABELS);
  map.addLayer({ id: 'relief', type: 'color-relief', source: 'dem-hs', layout: { visibility: vis(L.relief) },
    paint: { 'color-relief-color': reliefColor(state.relief, 'land'), 'color-relief-opacity': RELIEF[state.relief].opacity } }, BEFORE_LABELS);
  map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: vis(L.satellite) },
    paint: { 'raster-saturation': -0.2, 'raster-brightness-max': 0.82, 'raster-contrast': 0.08 } }, BEFORE_LABELS);
  map.addLayer({ id: 'night', type: 'raster', source: 'night', layout: { visibility: vis(L.night) },
    paint: { 'raster-opacity': 0.92, 'raster-contrast': 0.25, 'raster-saturation': 0.15, 'raster-fade-duration': 200 } }, BEFORE_LABELS);
  map.addLayer({ id: 'hillshade', type: 'hillshade', source: 'dem-hs',
    paint: { ...HILLSHADE[L.relief ? 'relief' : 'plain'] } }, BEFORE_LABELS);

  // dim everything outside Oman
  map.addSource('mask', { type: 'geojson', data: maskGeoJSON(D.oman) });
  map.addLayer({ id: 'mask', type: 'fill', source: 'mask', paint: { 'fill-color': '#02040a', 'fill-opacity': 0.52 } }, BEFORE_LABELS);

  map.addSource('wil', { type: 'geojson', data: D.wilayats });
  // spotlight: darkens every wilayat outside the selected area
  map.addLayer({ id: 'wil-dim', type: 'fill', source: 'wil', filter: ['==', ['id'], -1],
    paint: { 'fill-color': '#01030a', 'fill-opacity': 0.55 } }, BEFORE_LABELS);
  map.addLayer({ id: 'wil-fill', type: 'fill', source: 'wil',
    paint: { 'fill-color': '#38bdf8', 'fill-opacity': ['case', ['boolean', ['feature-state', 'hover'], false], 0.08, 0] } }, BEFORE_LABELS);
  map.addLayer({ id: 'wil-line', type: 'line', source: 'wil',
    paint: { 'line-color': '#6d8cc7', 'line-opacity': ['interpolate', ['linear'], ['zoom'], 5, 0.16, 9, 0.38], 'line-width': 0.8, 'line-dasharray': [3, 2] } }, BEFORE_LABELS);
  map.addLayer({ id: 'wil-sel', type: 'line', source: 'wil', filter: ['==', ['id'], -1],
    paint: { 'line-color': '#a78bfa', 'line-width': 2.4, 'line-opacity': 0.95, 'line-blur': 0.5 } }, BEFORE_LABELS);

  map.addSource('oman', { type: 'geojson', data: D.oman });
  map.addLayer({ id: 'oman-glow', type: 'line', source: 'oman',
    paint: { 'line-color': '#38bdf8', 'line-opacity': 0.32,
      'line-width': ['interpolate', ['linear'], ['zoom'], 4, 6, 10, 16], 'line-blur': ['interpolate', ['linear'], ['zoom'], 4, 5, 10, 14] } }, BEFORE_LABELS);
  map.addLayer({ id: 'oman-line', type: 'line', source: 'oman',
    paint: { 'line-color': '#a5dcff', 'line-width': ['interpolate', ['linear'], ['zoom'], 4, 1, 10, 1.8], 'line-opacity': 0.9 } }, BEFORE_LABELS);

  addContours(map);

  map.addSource('heat', { type: 'geojson', data: heatGeoJSON(D.sites) });
  map.addLayer({ id: 'heat', type: 'heatmap', source: 'heat', layout: { visibility: vis(L.heat) },
    paint: {
      'heatmap-weight': heatWeight(state.year),
      'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 5, 0.7, 12, 2.4],
      'heatmap-radius': ['interpolate', ['exponential', 1.6], ['zoom'], 5, 7, 9, 22, 13, 70],
      'heatmap-color': ['interpolate', ['linear'], ['heatmap-density'],
        0, 'rgba(0,0,0,0)', 0.12, 'rgba(34,197,94,0.28)', 0.3, 'rgba(163,230,53,0.45)', 0.5, 'rgba(250,204,21,0.6)',
        0.72, 'rgba(251,146,60,0.75)', 1, 'rgba(239,68,68,0.9)'],
      'heatmap-opacity': 0.85,
    } }, BEFORE_LABELS);

  // every building: Overture Maps PMTiles, or the basemap's OpenStreetMap buildings as a fallback
  state.dcClear = dcClearing(D);
  addBuildingLayers(map, { bld: state.bld, visible: L.buildings, mode: state.bldMode, beforeId: BEFORE_LABELS, clear: state.dcClear });

  map.setTerrain({ source: 'dem', exaggeration: state.exag });
  map.setSky({
    'sky-color': '#050b1d', 'sky-horizon-blend': 0.55, 'horizon-color': '#1a2d57', 'horizon-fog-blend': 0.6,
    'fog-color': '#060b18', 'fog-ground-blend': 0.35,
    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0],
  });
}

/** Contour lines generated in a worker from the same DEM (maplibre-contour). */
function addContours(map) {
  if (!window.mlcontour) return;
  try {
    const T = state.dem;
    const demSource = new mlcontour.DemSource({
      url: T.kind === 'mapterhorn' ? T.tiles : DEM_RAW, encoding: 'terrarium', maxzoom: 12, worker: true, cacheSize: 120, timeoutMs: 15000,
    });
    demSource.setupMaplibre(maplibregl);
    map.addSource('contours', {
      type: 'vector', maxzoom: 15,
      tiles: [demSource.contourProtocolUrl({
        multiplier: 1,
        thresholds: { 7: [500, 1000], 9: [250, 1000], 10: [200, 1000], 11: [100, 500], 12: [50, 250], 13: [25, 100], 14: [20, 100] },
        contourLayer: 'contours', elevationKey: 'ele', levelKey: 'level', extent: 4096, buffer: 1,
      })],
    });
    const on = vis(state.layers.contours);
    map.addLayer({ id: 'contour-lines', type: 'line', source: 'contours', 'source-layer': 'contours', minzoom: 7, layout: { visibility: on },
      filter: ['>', ['get', 'ele'], 0],
      paint: {
        'line-color': ['match', ['get', 'level'], 1, 'rgba(255,240,210,0.62)', 'rgba(230,236,255,0.3)'],
        'line-width': ['match', ['get', 'level'], 1, 1.3, 0.75],
      } }, BEFORE_LABELS);
    map.addLayer({ id: 'contour-labels', type: 'symbol', source: 'contours', 'source-layer': 'contours', minzoom: 9, layout: { visibility: on,
      'symbol-placement': 'line', 'text-size': 10, 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'],
      'text-font': ['Montserrat Medium', 'Open Sans Regular', 'Noto Sans Regular'] },
      filter: ['all', ['>', ['get', 'level'], 0], ['>', ['get', 'ele'], 0]],
      paint: { 'text-color': '#f5e6c8', 'text-halo-color': 'rgba(6,8,16,0.85)', 'text-halo-width': 1.2 } });
  } catch (err) {
    console.warn('contours unavailable', err);
  }
}

/**
 * Footprints of the data centres drawn with their own model (at true size, rotated like the model).
 * The real buildings under them are hidden so the model doesn't clip through houses at its
 * generalised position.
 */
function dcClearing(D) {
  const polys = [];
  for (const d of D.dcs) {
    const L = lookMesh(d.id);
    if (!L || !['operational', 'under_construction'].includes(d.status)) continue;
    const [w, h] = L.size;
    const a = ((d.rot || 0) * Math.PI) / 180; // deck.gl yaw: counter-clockwise from east
    const ring = [[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]].map(([sx, sy]) => {
      const x = (sx * w) / 2, y = (sy * h) / 2;
      return offsetM([d.lon, d.lat], x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a));
    });
    polys.push([ring]);
  }
  return polys.length ? { type: 'MultiPolygon', coordinates: polys } : null;
}

function maskGeoJSON(oman) {
  const outer = [[-180, -85], [-180, 85], [180, 85], [180, -85], [-180, -85]];
  const outerCW = ringArea(outer) > 0;
  const g = oman.features[0].geometry;
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  const holes = polys.map((p) => {
    const r = p[0].slice();
    return (ringArea(r) > 0) === outerCW ? r.reverse() : r; // holes wind opposite to the outer ring
  });
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [outer, ...holes] } };
}

function heatGeoJSON(sites) {
  return {
    type: 'FeatureCollection',
    features: sites.map((s) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [s.lon, s.lat] },
      properties: Object.fromEntries(YEARS.map((y, yi) => [`e${y}`, Math.round(s.emf[yi] * 100) / 100])),
    })),
  };
}
const heatWeight = (y) => ['interpolate', ['linear'], ['get', `e${y}`], 0, 0, 0.6, 0.25, 2, 0.6, 5, 1];

/* ============================================================== data prep */
function vivid(hex) {
  let [r, g, b] = hex2rgb(hex || '#88aaff').map((v) => v / 255);
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, s = 0, l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  s = Math.max(s, 0.55); l = clamp(l, 0.6, 0.76);
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
  const f = (t) => { t = (t + 1) % 1; return t < 1 / 6 ? p + (q - p) * 6 * t : t < 1 / 2 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p; };
  return [f(h + 1 / 3), f(h), f(h - 1 / 3)].map((v) => Math.round(v * 255));
}

function prepCables(D) {
  const BB = [36, -4, 82, 32]; // region where pulses animate
  const inBB = ([x, y]) => x >= BB[0] && x <= BB[2] && y >= BB[1] && y <= BB[3];
  D.cablePaths = [];
  const segs = [];
  for (const c of D.cables.cables) {
    c.rgb = vivid(c.color);
    c.cssColor = `rgb(${c.rgb.join(',')})`;
    for (const path of c.paths) {
      D.cablePaths.push({ cable: c, color: c.rgb, path });
      let cur = [];
      const flush = () => { if (cur.length > 1) { const ts = pathTimestamps(cur); segs.push({ path: cur, ts, len: ts[ts.length - 1], color: c.rgb, planned: c.planned }); } cur = []; };
      for (const p of path) { if (inBB(p)) cur.push(p); else flush(); }
      flush();
    }
  }
  const live = segs.filter((s) => !s.planned && s.len > 30);
  const maxLen = Math.max(...live.map((s) => s.len));
  D.cableCycle = maxLen + 700;
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  D.cablePulses = [];
  for (const s of live) {
    for (let k = 0; k < 2; k++) {
      const o = rnd() * (D.cableCycle - s.len);
      D.cablePulses.push({ path: s.path, ts: s.ts.map((v) => v + o), color: s.color });
    }
  }
  D.landingPoints = D.cables.landingPoints.map((l, k) => ({ ...l, kind: 'lp', short: l.name.split(',')[0], rot: ((k * 37) % 80) - 40 }));
  D.landingPointsOman = D.landingPoints.filter((l) => l.oman);
  for (const l of D.landingPointsOman) l.wil = wilayatAt(D.wilayats, l.coord[0], l.coord[1]);
}

function prepLinks(D) {
  const nodes = D.dcs.filter((d) => d.hub && (d.status === 'operational' || d.status === 'under_construction'));
  const defs = [];
  if (nodes.length) {
    const tree = [nodes[0]], rest = nodes.slice(1);
    while (rest.length) {
      let best = null;
      for (const a of tree) for (const b of rest) {
        const d = distM([a.lon, a.lat], [b.lon, b.lat]);
        if (!best || d < best.d) best = { a, b, d };
      }
      defs.push({ a: best.a, b: best.b, kind: 'dc' });
      tree.push(best.b);
      rest.splice(rest.indexOf(best.b), 1);
    }
    for (const d of nodes) {
      let best = null;
      for (const l of D.landingPointsOman) { const k = distM([d.lon, d.lat], l.coord); if (!best || k < best.k) best = { l, k }; }
      if (best && best.k < 80000) defs.push({ a: d, lp: best.l, kind: 'lp' });
    }
  }
  D.linkDefs = defs;
  D.links = [];
  D.linkVer = 0;
}

function buildLinkPaths(D) {
  let seed = 11;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  D.links = D.linkDefs.map((l) => {
    const src = [l.a.lon, l.a.lat, zOf(l.a) + 40];
    const dst = l.kind === 'dc' ? [l.b.lon, l.b.lat, zOf(l.b) + 40] : [l.lp.coord[0], l.lp.coord[1], zOf(l.lp) + 9];
    const d = distM(src, dst);
    const path = arcPath(src, dst, d > 150000 ? 0.16 : 0.32, 44);
    const off = rnd() * 0.25;
    return {
      path, ts: path.map((_, i) => i / (path.length - 1) + off), a: l.a.i, b: l.kind === 'dc' ? l.b.i : -1, lp: l.lp?.id,
      color: l.kind === 'dc' ? [251, 191, 36, 105] : [56, 189, 248, 120],
    };
  });
  D.linkVer++;
}

function recomputeZ() {
  const k = state.layers.terrain ? state.exag : 0;
  for (const s of app.D.sites) { s.z = s.ele * k; s.zt = undefined; }
  for (const d of app.D.dcs) { d.z = (d.ele || 0) * k; d.zt = undefined; }
  for (const l of app.D.landingPoints) { l.z = (l.ele || 0) * k; l.zt = undefined; }
  state.zVer++;
  buildLinkPaths(app.D);
  refreshLOD(true);
}

function recomputeVisible() {
  const { D } = app;
  let opBits = 0;
  OPERATORS.forEach((o, k) => { if (state.ops.has(o.mnc)) opBits |= 1 << k; });
  let techBits = 0;
  state.techs.forEach((k) => { techBits |= 1 << k; });
  const F = state.focus;
  state.visible = D.sites.filter((s) => (s.opMask & opBits) && (s.techMask[state.yi] & techBits) && (!F?.only || F.sites.has(s.i)));
  const src = app.map?.getSource('heat');
  if (src) src.setData(heatGeoJSON(state.visible));
  refreshLOD(true);
}

/* ============================================================== level of detail */
let lodKey = '';
function refreshLOD(force = false) {
  const { map } = app;
  if (!map || !app.D) return;
  state.zoom = map.getZoom();
  state.lat = map.getCenter().lat;
  const showTowers = state.view === 'models' && state.layers.towers && (!state.solo || state.solo === 'towers');
  const near = showTowers ? pickNear(state.visible, map, scales(state).k) : [];
  const key = near.map((s) => s.i).join(',');
  if (force || key !== lodKey || !state.mdl) {
    lodKey = key;
    state.mdl = buildModelSets(state.visible, near);
  }
  refineZ(near);
}

/** Snap nearby models to the terrain MapLibre is actually rendering (it includes exaggeration). */
function refineZ(near) {
  const { map, D } = app;
  if (!state.layers.terrain || map.getZoom() < 11) return;
  const c = map.getCenter();
  let changed = false, dcChanged = false;
  const upd = (o, lon, lat) => {
    const q = map.queryTerrainElevation([lon, lat]);
    if (q == null || !Number.isFinite(q)) return false;
    if (o.zt == null || Math.abs(o.zt - q) > 0.3) { o.zt = q; return true; }
    return false;
  };
  for (const s of near) if (upd(s, s.lon, s.lat)) changed = true;
  const b = state.selected?.kind === 'bld' ? state.selected : null;
  if (b && upd(b, b.lon, b.lat)) { b.z = b.zt; changed = true; }
  for (const d of D.dcs) {
    const dist = distM([d.lon, d.lat], [c.lng, c.lat]);
    if (dist >= 40000) continue;
    // close up, the model stands on the highest ground under its footprint; further out its centre is enough
    const q = dist < 4000 && map.getZoom() >= 13 ? footprintTop(d) : map.queryTerrainElevation([d.lon, d.lat]);
    if (q != null && Number.isFinite(q) && (d.zt == null || Math.abs(d.zt - q) > 0.3)) { d.zt = q; dcChanged = true; }
  }
  for (const l of D.landingPointsOman) if (distM(l.coord, [c.lng, c.lat]) < 40000 && upd(l, l.coord[0], l.coord[1])) dcChanged = true;
  if (dcChanged) buildLinkPaths(D);
  if (changed || dcChanged) state.zVer++;
}

/**
 * Ground under a data centre for its model: the highest point of the model's footprint, so a big
 * site on a slope stands on a terrace (the model's foundation skirt fills the low side) instead of
 * sinking into the hill.
 */
function footprintTop(d) {
  const map = app.map;
  let top = map.queryTerrainElevation([d.lon, d.lat]);
  if (top == null || !Number.isFinite(top)) return null;
  const L = lookMesh(d.id);
  if (!L) return top;
  const [w, h] = L.size;
  const a = ((d.rot || 0) * Math.PI) / 180;
  for (let i = 0; i < 5; i++) {
    for (let j = 0; j < 5; j++) {
      const x = ((i / 4 - 0.5) * w) * 0.95, y = ((j / 4 - 0.5) * h) * 0.95;
      const e = map.queryTerrainElevation(offsetM([d.lon, d.lat], x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)));
      if (Number.isFinite(e) && e > top) top = e;
    }
  }
  return top;
}

function wireLOD(map) {
  let timer = null;
  map.on('move', () => {
    if (timer) return;
    timer = setTimeout(() => { timer = null; refreshLOD(); }, 160);
  });
  // camera flights move the map with jumpTo, which fires moveend every frame: the throttled
  // 'move' refresh covers them, and fly() refreshes once more on arrival
  map.on('moveend', () => { if (!cameraBusy()) refreshLOD(); });
  map.on('idle', () => refreshLOD());
}

/* ============================================================== actions */
function toggleLayer(key, on) {
  const map = app.map;
  state.layers[key] = on;
  const show = (id, v) => map.getLayer(id) && map.setLayoutProperty(id, 'visibility', vis(v));
  if (key === 'heat') applySoloNative();
  if (key === 'boundaries') { show('wil-line', on); show('wil-fill', on); }
  if (key === 'buildings') { for (const id of BLD_LAYERS) show(id, on); if (!on && state.selected?.kind === 'bld') select(null); }
  if (key === 'fly') { try { localStorage.setItem('oman3d.fly', on ? '1' : '0'); } catch { /* storage blocked */ } return; }
  if (key === 'contours') { show('contour-lines', on); show('contour-labels', on); }
  if (key === 'night') show('night', on);
  if (key === 'relief' || key === 'satellite') {
    show('relief', state.layers.relief);
    show('relief-sea', state.layers.relief);
    show('sat', state.layers.satellite);
    const hs = state.layers.satellite ? { ...HILLSHADE.relief, ...HILLSHADE.sat } : HILLSHADE[state.layers.relief ? 'relief' : 'plain'];
    for (const [p, v] of Object.entries(hs)) map.setPaintProperty('hillshade', p, v);
    map.setPaintProperty('mask', 'fill-opacity', state.layers.satellite ? 0.38 : 0.52);
  }
  if (key === 'terrain') {
    map.setTerrain(on ? { source: 'dem', exaggeration: state.exag } : null);
    recomputeZ();
  }
  if (key === 'towers') refreshLOD(true);
  UI.renderLegend();
}

function setRelief(key) {
  if (!RELIEF[key]) return;
  state.relief = key;
  for (const [id, part] of [['relief', 'land'], ['relief-sea', 'sea']]) {
    app.map.setPaintProperty(id, 'color-relief-color', reliefColor(key, part));
    app.map.setPaintProperty(id, 'color-relief-opacity', RELIEF[key].opacity);
  }
  if (!state.layers.relief) { toggleLayer('relief', true); UI.syncToggles(); }
  UI.renderLegend();
}

function setExag(v) {
  state.exag = v;
  if (state.layers.terrain) app.map.setTerrain({ source: 'dem', exaggeration: v });
  recomputeZ();
}

function setYear(y) {
  state.year = y;
  state.yi = YEARS.indexOf(y);
  recomputeVisible();
  app.map.setPaintProperty('heat', 'heatmap-weight', heatWeight(y));
  UI.updateTimeline(y);
  UI.refreshTechChips();
  UI.renderLegend();
  rerenderPanel(true);
}

/** Show only one layer group (null = everything). Native layers follow along. */
function setSolo(key, opts = {}) {
  state.solo = key && (state.solo !== key || opts.keep) ? key : null;
  if (state.solo && !state.layers[state.solo]) { state.layers[state.solo] = true; UI.syncToggles(); }
  applySoloNative();
  UI.renderSolo();
  UI.renderLegend();
  refreshLOD(true);
}
function applySoloNative() {
  const s = state.solo;
  app.map.setLayoutProperty('heat', 'visibility', vis(state.layers.heat && (!s || s === 'heat')));
}

function fitBounds(pts, opts = {}) {
  if (!pts.length) return;
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  fitBox([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)], opts);
}
/**
 * Fly so a [w, s, e, n] box fills the part of the screen the panels leave free.
 * opts.auto: a map click, so don't pull the camera back out if it is already closer than the fit.
 */
function fitBox(b, opts = {}) {
  const map = app.map;
  const bounds = [[b[0], b[1]], [b[2], b[3]]];
  const base = { bearing: map.getBearing(), maxZoom: opts.maxZoom ?? 11 };
  const cam = map.cameraForBounds(bounds, { ...base, padding: viewPadding(true) }) || map.cameraForBounds(bounds, { ...base, padding: 24 });
  if (!cam) return;
  if (opts.auto && map.getZoom() > cam.zoom + 0.6) return;
  const c = LngLatOf(cam.center);
  fly({ center: c, zoom: cam.zoom, bearing: cam.bearing ?? map.getBearing(), pitch: opts.pitch ?? 45, duration: opts.duration ?? flightMs(c, cam.zoom) });
}

/** Every camera flight goes through here (see camera.js for why not MapLibre's flyTo). */
function fly(opts) {
  return flyCamera(opts).then((arrived) => { refreshLOD(); return arrived; });
}
app.fly = fly;
const LngLatOf = (c) => (Array.isArray(c) ? c : [c.lng, c.lat]);

/** Flight time that grows with the zoom change and the distance (in screens) to travel. */
function flightMs(center, zoom) {
  const map = app.map;
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 0;
  const c = map.getCenter();
  const viewM = metersPerPixel(map.getZoom(), c.lat) * map.getCanvas().clientWidth;
  const screens = distM([c.lng, c.lat], center) / Math.max(viewM, 1);
  return clamp(800 + 260 * Math.abs(zoom - map.getZoom()) + 520 * Math.log2(1 + screens), 1000, 4200);
}
function fitDCs() { fitBounds(app.D.dcs.map((d) => [d.lon, d.lat]), { pitch: 52 }); }
function fitCables() { fitBounds([[43, 5], [72, 27]], { pitch: 30, maxZoom: 5.5 }); }

function rerenderPanel(quiet = false) {
  const sel = state.selected;
  if (!sel) return;
  UI.setQuiet(quiet);
  UI.rememberScroll();
  if (sel.kind === 'site') UI.renderSite(app.D.sites[sel.i]);
  else if (sel.kind === 'wil' || sel.kind === 'gov' || sel.kind === 'hex') UI.renderArea(areaContents(sel));
  else if (sel.kind === 'dc') UI.renderDC(app.D.dcs[sel.i]);
  else if (sel.kind === 'bld') UI.renderBuilding(sel);
  else if (sel.kind === 'insights') UI.renderInsights();
  UI.restoreScroll();
  UI.setQuiet(false);
}

function syncSiteParam(id) {
  const u = new URL(location.href);
  if (id) u.searchParams.set('site', id); else u.searchParams.delete('site');
  history.replaceState(null, '', u);
}

let focusVer = 0;
function setFocus(f) {
  const was = !!state.focus?.only;
  state.focus = f ? { ...f, ver: ++focusVer } : null;
  if (was || f?.only) recomputeVisible();
}
function setFocusOnly(on) {
  if (!state.focus) return;
  state.focus = { ...state.focus, only: on, ver: ++focusVer };
  recomputeVisible();
}
function setSpotlight(filterDim, filterSel) {
  const map = app.map;
  map.setFilter('wil-dim', filterDim || ['==', ['id'], -1]);
  map.setFilter('wil-sel', filterSel || ['==', ['id'], -1]);
}

/**
 * Select something and open its panel. fly: true = fly into its 3D close-up, 'auto' = the same
 * for a map click (never pulls the camera back out), false = keep the camera where it is.
 */
function select(sel, fly = false) {
  const { D, map } = app;
  stopOrbit();
  state.selected = sel;
  setSpotlight(null);
  if (!['wil', 'gov', 'hex'].includes(sel?.kind)) setFocus(null);
  syncSiteParam(sel?.kind === 'site' ? D.sites[sel.i].id : null);
  if (sel?.kind === 'bld') prepBuilding(sel);
  highlightBuilding(map, sel?.kind === 'bld' ? sel : null);
  updateBuildingPaint();
  UI.renderLegend();
  if (!sel) { UI.closePanel(); return; }
  if (sel.kind === 'site') {
    UI.renderSite(D.sites[sel.i]);
    if (fly) closeUp(sel, fly);
    countAround(sel);
  } else if (sel.kind === 'dc') {
    UI.renderDC(D.dcs[sel.i]);
    if (fly) closeUp(sel, fly);
  } else if (sel.kind === 'bld') {
    UI.renderBuilding(sel);
    if (fly) closeUp(sel, fly);
    countAround(sel);
  } else if (sel.kind === 'cable') {
    const c = D.cables.cables.find((x) => x.id === sel.id);
    if (!c) return;
    UI.renderCable(c);
    if (fly) fitBounds(c.paths.flat().filter(([x, y]) => x > 30 && x < 90 && y > -15 && y < 35), { pitch: 45, maxZoom: 7, auto: fly === 'auto' });
  } else if (sel.kind === 'lp') {
    const l = D.landingPoints.find((x) => x.id === sel.id);
    if (!l) return;
    UI.renderLP(l);
    if (fly) closeUp(sel, fly);
  } else if (sel.kind === 'wil' || sel.kind === 'gov' || sel.kind === 'hex') {
    selectArea(sel, fly);
  } else if (sel.kind === 'dclist') {
    UI.renderDCList();
  } else if (sel.kind === 'cablelist') {
    UI.renderCableList();
  } else if (sel.kind === 'insights') {
    UI.renderInsights();
  }
}

function selectWilayat(wi, fly = false) { select({ kind: 'wil', wi }, fly); }
function selectGov(g, fly = false) { select({ kind: 'gov', g }, fly); }

/** Everything inside an area: sites, data centres, landing stations, cables and places. */
function areaContents(sel) {
  const { D } = app;
  if (sel.kind === 'hex') {
    const sites = sel.points;
    const [lon, lat] = sel.position;
    const inHex = (x, y) => distM([x, y], [lon, lat]) <= sel.radius;
    const dcs = D.dcs.filter((d) => inHex(d.lon, d.lat));
    const lps = D.landingPointsOman.filter((l) => inHex(l.coord[0], l.coord[1]));
    const places = D.places.filter(([, x, y]) => inHex(x, y));
    return { ...sel, title: `${sites.length} site${sites.length === 1 ? '' : 's'} in this hexagon`, sub: `${(sel.radius / 1000).toFixed(sel.radius < 1000 ? 2 : 1)} km hex bin`, sites, dcs, lps, cables: cablesAt(lps), places, km2: (3 * Math.sqrt(3) / 2) * (sel.radius / 1000) ** 2 };
  }
  const feats = sel.kind === 'wil'
    ? D.wilayats.features.filter((f) => f.properties.wi === sel.wi)
    : D.wilayats.features.filter((f) => f.properties.govIdx === sel.g);
  if (!feats.length) return null;
  const wis = new Set(feats.map((f) => f.properties.wi));
  const sites = D.sites.filter((s) => wis.has(s.wil));
  const dcs = D.dcs.filter((d) => wis.has(d.wil));
  const lps = D.landingPointsOman.filter((l) => wis.has(l.wil));
  const places = D.places.filter(([, x, y]) => feats.some((f) => {
    const b = f.bbox;
    return x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] && pointInGeom([x, y], f.geometry);
  }));
  const p = feats[0].properties;
  const km2 = feats.reduce((a, f) => a + geomKm2(f.geometry), 0);
  const bbox = feats.reduce((b, f) => [Math.min(b[0], f.bbox[0]), Math.min(b[1], f.bbox[1]), Math.max(b[2], f.bbox[2]), Math.max(b[3], f.bbox[3])], [180, 90, -180, -90]);
  const wilayats = sel.kind === 'gov' ? feats.map((f) => f.properties).sort((a, b) => b.sites - a.sites) : null;
  return {
    ...sel, feats, wilayats, bbox, sites, dcs, lps, cables: cablesAt(lps), places, km2,
    title: sel.kind === 'wil' ? p.name : D.meta.govs[sel.g].name,
    sub: sel.kind === 'wil' ? `${p.gov} Governorate` : `${feats.length} wilayats`,
    govIdx: p.govIdx,
  };
}
function cablesAt(lps) {
  const names = [...new Set(lps.flatMap((l) => l.cables))];
  return names.map((n) => app.D.cables.cables.find((c) => c.name === n)).filter(Boolean);
}
function geomKm2(g) {
  const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
  let a = 0;
  for (const p of polys) {
    p.forEach((ring, i) => {
      const lat = ring.reduce((s, q) => s + q[1], 0) / ring.length;
      const k = 111.32 * Math.cos((lat * Math.PI) / 180) * 110.574;
      a += (i === 0 ? 1 : -1) * Math.abs(ringArea(ring)) * k;
    });
  }
  return a;
}

function selectArea(sel, fly) {
  const A = areaContents(sel);
  if (!A) return;
  state.selected = sel;
  if (sel.kind === 'wil') setSpotlight(['!=', ['id'], sel.wi], ['==', ['id'], sel.wi]);
  else if (sel.kind === 'gov') setSpotlight(['!=', ['get', 'govIdx'], sel.g], ['==', ['get', 'govIdx'], sel.g]);
  setFocus({ kind: sel.kind, sites: new Set(A.sites.map((s) => s.i)), dcs: new Set(A.dcs.map((d) => d.i)), only: state.focus?.only && state.focus.kind === sel.kind ? true : false });
  UI.renderArea(A);
  if (fly) fitArea(A, { auto: fly === 'auto' });
}

/** Fly to an area in 3D: the whole wilayat / governorate / hexagon, tilted. */
function fitArea(A, opts = {}) {
  if (A.bbox) { fitBox(A.bbox, { pitch: 58, maxZoom: 13, ...opts }); return; }
  const [lon, lat] = A.position, r = A.radius * 1.05;
  const sw = offsetM([lon, lat], -r, -r), ne = offsetM([lon, lat], r, r);
  fitBox([sw[0], sw[1], ne[0], ne[1]], { pitch: 60, maxZoom: 15.5, ...opts });
}
app.fitArea = fitArea;

/** Where the camera looks for a selection (null for lists, panels and cables). */
function targetOf(sel) {
  const { D } = app;
  if (!sel) return null;
  if (sel.kind === 'site') { const s = D.sites[sel.i]; return [s.lon, s.lat]; }
  if (sel.kind === 'dc') { const d = D.dcs[sel.i]; return [d.lon, d.lat]; }
  if (sel.kind === 'lp') return D.landingPoints.find((x) => x.id === sel.id)?.coord || null;
  if (sel.kind === 'bld') return [sel.lon, sel.lat];
  if (sel.kind === 'hex') return sel.position;
  if (sel.kind === 'wil' || sel.kind === 'gov') { const A = areaContents(sel); return A?.bbox ? [(A.bbox[0] + A.bbox[2]) / 2, (A.bbox[1] + A.bbox[3]) / 2] : null; }
  return null;
}

/**
 * The "See the 3D model" camera for anything you can click: a tilted close-up centred in the
 * free part of the screen. fly = 'auto' (map click) keeps the zoom if you are already closer.
 */
function closeUp(sel = state.selected, fly = true) {
  if (!sel) return;
  if (['wil', 'gov', 'hex'].includes(sel.kind)) { const A = areaContents(sel); if (A) fitArea(A, { auto: fly === 'auto' }); return; }
  const preset = CLOSE_UP[sel.kind];
  const center = targetOf(sel);
  if (!preset || !center) return;
  // a map click while already closer than the preset keeps a little of that closeness
  const zoom = fly === 'auto' ? clamp(app.map.getZoom(), preset.zoom, preset.zoom + 0.8) : preset.zoom;
  flyTo(center, zoom, { pitch: preset.pitch, ground: groundOf(sel) });
}

/** Ground elevation under a selection as the terrain draws it (exaggerated metres), when known. */
function groundOf(sel) {
  const { D } = app;
  const k = state.layers.terrain ? state.exag : 0;
  if (sel.kind === 'site') { const s = D.sites[sel.i]; return () => s.zt ?? s.ele * k; }
  if (sel.kind === 'dc') { const d = D.dcs[sel.i]; return () => d.zt ?? (d.ele || 0) * k; }
  if (sel.kind === 'lp') { const l = D.landingPoints.find((x) => x.id === sel.id); return l ? () => l.zt ?? (l.ele || 0) * k : undefined; }
  if (sel.kind === 'bld') return () => sel.zt ?? sel.z;
  return undefined;
}

/** Keep the focus point inside the area not covered by the side panels. */
export function viewPadding(panelOpen = !!state.selected) {
  if (window.innerWidth <= 900) return { left: 0, right: 0, top: 150, bottom: panelOpen ? window.innerHeight * 0.55 : 120 };
  return { left: 350, right: panelOpen ? 430 : 0, top: 50, bottom: 100 };
}
app.viewPadding = viewPadding;
/**
 * Camera offset that centres the target in the free area. Used instead of `padding`,
 * which MapLibre keeps on the map and then adds to every later fitBounds.
 */
export function viewOffset(panelOpen = !!state.selected) {
  const p = viewPadding(panelOpen);
  return [(p.left - p.right) / 2, (p.top - p.bottom) / 2];
}

/**
 * Fly so `center` sits in the middle of the free part of the screen. opts.ground: the target's
 * ground elevation (or a function returning it); places without one get it sampled from the DEM.
 */
function flyTo(center, zoom, opts = {}) {
  let ground = opts.ground;
  if (ground === undefined && state.layers.terrain) {
    let sampled = null;
    sampleElevation(center[0], center[1]).then((e) => { sampled = e * state.exag; }).catch(() => {});
    ground = () => sampled;
  }
  return fly({
    center, zoom, ground, pitch: opts.pitch ?? 60, bearing: opts.bearing ?? app.map.getBearing(),
    duration: opts.duration ?? flightMs(center, zoom), offset: viewOffset(),
  });
}

function home() {
  stopTour();
  if (state.solo) setSolo(null);
  select(null);
  fly({ ...HOME, duration: 2800, offset: viewOffset(false) });
}

/* ============================================================== orbit */
// Slow turn around the selected object (or the screen centre). Any drag, scroll or new flight stops it.
function orbit(on) {
  const want = on ?? !isOrbiting();
  if (!want) { stopOrbit(); return; }
  const t = targetOf(state.selected);
  startOrbit(t || app.map.getCenter().toArray());
}

/* ============================================================== buildings */
let bldPaintKey = '';
/** Building colours: by height or source; tinted by distance while a tower is selected. */
function updateBuildingPaint() {
  const { map, D } = app;
  if (!map) return;
  const sel = state.selected;
  const s = sel?.kind === 'site' ? D.sites[sel.i] : null;
  const near = s ? [s.lon, s.lat] : null;
  const key = `${state.bldMode}|${near}|${!!map.getLayer('bld-parts')}`;
  if (key === bldPaintKey) return;
  bldPaintKey = key;
  const expr = colorExpr(state.bldMode, near);
  for (const id of BLD_LAYERS) if (map.getLayer(id)) map.setPaintProperty(id, 'fill-extrusion-color', expr);
}
function setBuildingMode(mode) {
  state.bldMode = mode === 'source' ? 'source' : 'height';
  updateBuildingPaint();
  UI.renderLegend();
}

/** Overture can't be reached: switch to the OpenStreetMap buildings in the basemap tiles. */
let osmFallback = false;
function useOsmBuildings() {
  const map = app.map;
  if (osmFallback || !map) return;
  osmFallback = true;
  if (state.selected?.kind === 'bld') select(null);
  removeBuildingLayers(map);
  state.bld = null;
  setBuildingArchive(null);
  // keep the buildings under the deck.gl models (the first 'custom' layer), as at startup
  const beforeId = map.getStyle().layers.find((l) => l.type === 'custom')?.id || BEFORE_LABELS;
  addBuildingLayers(map, { bld: null, visible: state.layers.buildings, mode: state.bldMode, beforeId, clear: state.dcClear });
  bldPaintKey = '';
  updateBuildingPaint();
  UI.renderLegend();
}

function buildingsPickable() {
  return state.layers.buildings && !state.solo && app.map.getZoom() >= BUILDINGS_MINZOOM + 0.3;
}
/** The building drawn under a screen point, if any. */
function buildingAt(point) {
  if (!buildingsPickable()) return null;
  const layers = BLD_LAYERS.filter((id) => app.map.getLayer(id));
  return layers.length ? app.map.queryRenderedFeatures(point, { layers })[0] || null : null;
}

/** Fill in what a building panel needs: ground height, wilayat, serving towers, neighbours. */
function prepBuilding(b) {
  const { D, map } = app;
  const here = [b.lon, b.lat];
  const q = state.layers.terrain ? map.queryTerrainElevation(here) : 0;
  b.z = Number.isFinite(q) ? q : 0;
  b.zt = b.z;
  b.wil = wilayatAt(D.wilayats, b.lon, b.lat);
  b.serving = servingSites(here);
  b.nearestDC = D.dcs.map((d) => ({ d, km: distM([d.lon, d.lat], here) / 1000 })).sort((x, y) => x.km - y.km)[0] || null;
  let place = null;
  for (const [name, lon, lat, pop] of D.places) {
    const m = distM([lon, lat], here);
    if (!place || m < place.m) place = { name, pop, m };
  }
  b.place = place;
}

/**
 * Tower sites around a point: the closest ones, the closest per operator, and whether the
 * point lies in one of the site's (simulated) sector beams.
 */
function servingSites(here) {
  const { D } = app;
  const near = [];
  for (const s of D.sites) {
    if (Math.abs(s.lat - here[1]) > 0.1 || Math.abs(s.lon - here[0]) > 0.11) continue;
    const m = distM([s.lon, s.lat], here);
    if (m > 10000) continue;
    const brg = bearing([s.lon, s.lat], here);
    const n = s.ops.length;
    const beamOf = (opIdx) => {
      for (let k = 0; k < s.sectors; k++) {
        if (opIdx != null && k % n !== opIdx) continue;
        const az = (s.az0 + (k * 360) / s.sectors) % 360;
        if (Math.abs((((brg - az) % 360) + 540) % 360 - 180) <= 32.5) return k;
      }
      return -1;
    };
    near.push({ s, m, brg, beam: beamOf(null), beamOf });
  }
  near.sort((a, b) => a.m - b.m);
  const best = [];
  OPERATORS.forEach((op, k) => {
    const x = near.find((y) => y.s.opMask & (1 << k));
    if (!x) return;
    const opIdx = x.s.ops.findIndex((o) => o.op === op);
    best.push({ ...x, op, beam: x.beamOf(opIdx < 0 ? null : opIdx) });
  });
  const within = (r) => near.filter((x) => x.m <= r).length;
  return { near: near.slice(0, 8), best, n250: within(250), n500: within(500), n1k: within(1000) };
}

/** Count the buildings around a selected tower or building (from the Overture tiles) for its panel. */
let aroundToken = 0;
function countAround(sel) {
  const tok = ++aroundToken;
  const here = sel.kind === 'site' ? [app.D.sites[sel.i].lon, app.D.sites[sel.i].lat] : [sel.lon, sel.lat];
  countBuildings(here[0], here[1], [100, 250, 500]).then((c) => {
    if (!c || tok !== aroundToken || state.selected !== sel) return;
    sel.around = c;
    UI.updateBuildingsAround(sel, c);
  }).catch((err) => console.warn('building count failed', err));
}

/* ============================================================== hover + keys */
/** Hover: buildings (when close enough) take priority over the wilayat underneath. One query per frame. */
function wireMapHover(map) {
  let wilHover = null, bldHover = null, pending = null, raf = 0;
  const setWil = (id) => {
    if (wilHover === id) return;
    if (wilHover != null) map.setFeatureState({ source: 'wil', id: wilHover }, { hover: false });
    wilHover = id;
    if (id != null) map.setFeatureState({ source: 'wil', id }, { hover: true });
  };
  const setBld = (f) => {
    const key = f && f.id != null ? `${f.source}|${f.sourceLayer}|${f.id}` : null;
    if ((bldHover?.key ?? null) === key) return;
    if (bldHover) { try { map.setFeatureState(bldHover.ref, { hover: false }); } catch { /* layer swapped */ } }
    bldHover = key ? { key, ref: { source: f.source, sourceLayer: f.sourceLayer, id: f.id } } : null;
    if (bldHover) map.setFeatureState(bldHover.ref, { hover: true });
  };
  const run = () => {
    raf = 0;
    const pt = pending;
    if (!pt) return;
    const bf = buildingAt(pt);
    if (bf) {
      setBld(bf);
      setWil(null);
      const b = buildingFromFeature(bf, map.unproject(pt));
      const h = b.hInfo;
      const label = b.name || (b.cls ? b.cls.replace(/_/g, ' ') : b.subtype ? `${b.subtype} building` : 'Building');
      UI.hud(`<b>${label.charAt(0).toUpperCase() + label.slice(1)}</b> <span>· ${h.known ? '' : '≈ '}${h.h.toFixed(0)} m${h.known ? '' : ' (estimated)'} · ${b.gsrc || 'unknown source'} · click to see which towers serve it</span>`);
      map.getCanvas().style.cursor = 'pointer';
      return;
    }
    setBld(null);
    const wf = state.layers.boundaries ? map.queryRenderedFeatures(pt, { layers: ['wil-fill'] })[0] : null;
    setWil(wf ? wf.id : null);
    if (wf) {
      const p = wf.properties;
      UI.hud(`<b>${p.name}</b> <span>· ${p.gov} · ${Number(p.sites).toLocaleString()} sites · ${Number(p.cells).toLocaleString()} cells · click to fly there and see everything inside</span>`);
    } else UI.hud(null);
    map.getCanvas().style.cursor = '';
  };
  map.on('mousemove', (e) => { pending = [e.point.x, e.point.y]; if (!raf) raf = requestAnimationFrame(run); });
  map.getCanvas().addEventListener('mouseleave', () => { pending = null; setBld(null); setWil(null); UI.hud(null); });
}

function wireKeys() {
  window.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (e.key === 'Escape') {
      if (isTouring()) stopTour();
      else if (isOrbiting()) stopOrbit();
      else if (state.selected) select(null);
      else if (state.solo) setSolo(null);
    }
    if (e.key === ' ') { e.preventDefault(); UI.togglePlay(); }
    if (e.key === 'ArrowRight' && e.shiftKey) setYear(Math.min(YEARS.at(-1), state.year + 1));
    if (e.key === 'ArrowLeft' && e.shiftKey) setYear(Math.max(YEARS[0], state.year - 1));
  });
}
