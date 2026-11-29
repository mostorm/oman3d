// Shared constants for the Oman 3D map.

export const YEARS = [2015, 2016, 2017, 2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025];

export const OPERATORS = [
  { mnc: '2', key: 'omantel', name: 'Omantel', short: 'OT', color: [34, 211, 238] },
  { mnc: '3', key: 'ooredoo', name: 'Ooredoo', short: 'OR', color: [251, 113, 133] },
  { mnc: '6', key: 'vodafone', name: 'Vodafone Oman', short: 'VF', color: [251, 191, 36] },
];
export const SHARED_COLOR = [192, 132, 252];

// Radio generations. `idx` = column in the site `counts` triplets (GSM, UMTS, LTE); 5G is simulated.
export const TECHS = [
  { key: '2G', radio: 'GSM', idx: 0, color: [245, 158, 11], band: '900/1800 MHz', node: 'BTS' },
  { key: '3G', radio: 'UMTS', idx: 1, color: [52, 211, 153], band: '2100 MHz', node: 'NodeB' },
  { key: '4G', radio: 'LTE', idx: 2, color: [56, 189, 248], band: '800/1800/2600 MHz', node: 'eNodeB' },
  { key: '5G', radio: 'NR', idx: 3, color: [232, 121, 249], band: '3.5 GHz (n78)', node: 'gNodeB' },
];

// ICNIRP 2020 general-public reference level at 900 MHz: the most restrictive band in use.
export const LIMIT_STRICT = 41.25; // V/m

// EMF colour ramp, keyed on % of the strict E-field reference level (log-interpolated).
export const EMF_STOPS = [
  [0.4, [34, 197, 94]],
  [1.2, [163, 230, 53]],
  [3.0, [250, 204, 21]],
  [7.0, [251, 146, 60]],
  [16.0, [239, 68, 68]],
];

export const STYLE_URL = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
// Arabic needs right-to-left ordering and letter joining, which MapLibre only does with this plugin
export const RTL_PLUGIN = 'https://unpkg.com/@mapbox/mapbox-gl-rtl-text@0.3.0/dist/mapbox-gl-rtl-text.js';
// 3D terrain, hillshade and contours: Mapterhorn's Copernicus GLO-30 elevation model (30 m),
// Terrarium-encoded WebP, 512 px tiles up to z12 over Oman, sea already flat at 0 m.
export const TERRAIN = {
  tiles: 'https://tiles.mapterhorn.com/{z}/{x}/{y}.webp', tileSize: 512, maxzoom: 12,
  attribution: '<a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">Terrain © Mapterhorn</a> (Copernicus GLO-30)',
};
// Fallback terrain: AWS Terrain Tiles (SRTM-based); the demclamp:// protocol flattens the sea floor.
export const DEM_TILES = 'demclamp://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
// Sea-floor colours always come from AWS, which includes bathymetry.
export const DEM_RAW = 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png';
export const SAT_TILES = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
export const NIGHT_TILES = 'https://gibs.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/2016-01-01/GoogleMapsCompatible_Level8/{z}/{y}/{x}.png';

// Every building in Oman: the Overture Maps buildings theme (OpenStreetMap + Microsoft/Google/Esri
// footprints) streamed as PMTiles. Overture keeps only the last two monthly releases, so the current
// one is looked up in its STAC catalog at startup; BUILDINGS_PMTILES is only the fallback.
export const OVERTURE_STAC = 'https://stac.overturemaps.org/catalog.json';
export const BUILDINGS_PMTILES = 'https://tiles.overturemaps.org/2026-11-18.0/buildings.pmtiles';
export const BUILDINGS_MINZOOM = 13;
// footprint sources, as Overture names them in `@geometry_source`
export const BLD_SOURCES = [
  ['OpenStreetMap', 'OpenStreetMap (mapped)', '#2dd4bf'],
  ['Microsoft ML Buildings', 'Microsoft (AI-traced)', '#60a5fa'],
  ['Google Open Buildings', 'Google (AI-traced)', '#4ade80'],
  ['Esri Community Maps', 'Esri Community Maps', '#fb923c'],
];
// building heights (m) → colour, used by the map layer and the legend
export const BLD_RAMP = [[0, '#1b2644'], [6, '#22345d'], [12, '#2b4479'], [25, '#3b62a6'], [50, '#5f8fe0'], [100, '#a8cdff'], [200, '#e8f4ff']];

// Camera for the close-up "3D model" view of each kind of thing you can click
export const CLOSE_UP = {
  site: { zoom: 17.2, pitch: 70 },
  dc: { zoom: 15.6, pitch: 64 },
  lp: { zoom: 16.5, pitch: 64 },
  bld: { zoom: 17.6, pitch: 62 },
  place: { zoom: 14.8, pitch: 62 },
};

export const HOME = { center: [56.9, 21.25], zoom: 5.85, pitch: 50, bearing: -10 };
export const INTRO = { center: [60.5, 14.5], zoom: 3.6, pitch: 20, bearing: 25 };

export const BEFORE_LABELS = 'waterway_label'; // first symbol layer in the CARTO dark style

export const LAYER_DEFAULTS = {
  towers: true,
  datacenters: true,
  cables: true,
  backbone: true,
  heat: false,
  boundaries: true,
  buildings: true,
  fly: true,        // fly into a 3D close-up of whatever you click (not a map layer)
  terrain: true,
  relief: true,
  contours: false,
  satellite: false,
  night: false,
};

// Terrain colour ramps for the MapLibre color-relief layers (metres).
// `land` colours the sea-clamped DEM (0 m = sea or coast, left transparent);
// `sea` colours the raw DEM below sea level and fades out in the shallows, so noisy
// below-zero pixels on land never turn into blue blobs.
// "Bands" uses pairs of stops 1 m apart to get flat hypsometric steps.
const steps = (bands) => bands.flatMap(([from, to, c]) => [from, c, to - 1, c]);
const fade = (hex, a) => { const n = parseInt(hex.slice(1), 16); return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`; };
const sea = (deep, mid, shallow) => [-6000, deep, -1500, mid, -120, shallow, -30, fade(shallow, 0.6), -6, fade(shallow, 0), 0, fade(shallow, 0)];
const land = (first, rest) => [0, fade(first, 0), 1, first, ...rest];
export const RELIEF = {
  desert: {
    label: 'Desert', opacity: 0.8,
    sea: sea('#031030', '#0a2c58', '#14607f'),
    land: land('#2c3a2b', [40, '#454430', 160, '#6a5b3b', 420, '#8a7045', 800, '#9b6a3b', 1250, '#8c4c2f', 1800, '#6c3a2c', 2350, '#9a8a82', 2900, '#ede7e0']),
    ramp: ['#0a2c58', '#14607f', '#2c3a2b', '#6a5b3b', '#9b6a3b', '#8c4c2f', '#ede7e0'],
    labels: ['−1.5 km', '0', '400', '1.2k', '2.9k m'],
  },
  neon: {
    label: 'Neon', opacity: 0.82,
    sea: sea('#05021a', '#160944', '#2d1478'),
    land: land('#06283a', [150, '#0a4458', 450, '#0e6f8a', 850, '#13a3a8', 1300, '#7c4dff', 1900, '#d946ef', 2500, '#fb7185', 3000, '#fde68a']),
    ramp: ['#160944', '#2d1478', '#06283a', '#0e6f8a', '#13a3a8', '#7c4dff', '#d946ef', '#fde68a'],
    labels: ['−1.5 km', '0', '450', '1.3k', '3k m'],
  },
  thermal: {
    label: 'Thermal', opacity: 0.82,
    sea: sea('#000004', '#0b0724', '#1d1147'),
    land: land('#2c0f5e', [250, '#55137d', 600, '#7f2482', 1000, '#a8327d', 1450, '#d0446c', 1950, '#f1605d', 2450, '#fd9a6a', 3000, '#fcfdbf']),
    ramp: ['#0b0724', '#2c0f5e', '#7f2482', '#d0446c', '#fd9a6a', '#fcfdbf'],
    labels: ['−1.5 km', '0', '600', '1.5k', '3k m'],
  },
  bands: {
    label: 'Bands', opacity: 0.84,
    sea: [...steps([[-7000, -3000, '#04122e'], [-3000, -1000, '#08254f'], [-1000, -200, '#0d3a6e']]), -200, '#15588a', -30, fade('#15588a', 0.6), -6, fade('#15588a', 0), 0, fade('#15588a', 0)],
    land: [0, fade('#1f3b2b', 0), 1, '#1f3b2b', 99, '#1f3b2b', ...steps([[100, 250, '#35502f'], [250, 500, '#566434'], [500, 750, '#7a7339'], [750, 1000, '#94773c'],
      [1000, 1250, '#9c6a38'], [1250, 1500, '#935734'], [1500, 1750, '#834632'], [1750, 2000, '#73403a'], [2000, 2500, '#8b7c78'], [2500, 3100, '#d9d2cc']])],
    ramp: ['#08254f', '#15588a', '#1f3b2b', '#566434', '#94773c', '#935734', '#73403a', '#d9d2cc'],
    labels: ['−1 km', '0', '500', '1.5k', '2.5k m'],
  },
};
