// DOM UI: controls, timeline, legend, search, detail panels and charts.
import { YEARS, OPERATORS, TECHS, LIMIT_STRICT, RELIEF, CLOSE_UP, BLD_SOURCES, BLD_RAMP, BUILDINGS_MINZOOM } from './config.js';
import { NEAR_STOPS } from './buildings.js';
import { lookMesh } from './dclooks.js';
import { $, $$, fmt, esc, safeUrl, rgb, pctOfLimit, meterPos, emfColor, downloadText, doyToDate, distM, clamp } from './util.js';
import { STRUCTS } from './models.js';
import { towerSVG, sectorRose, dcSVG } from './schematic.js';

let app = null;
let charts = [];
let quiet = false; // suppress chart animations when re-rendering for a year change
export function setQuiet(q) { quiet = q; }

Chart.defaults.color = '#8d99bb';
Chart.defaults.font.family = 'Inter, system-ui, sans-serif';
Chart.defaults.font.size = 10.5;
Chart.defaults.borderColor = 'rgba(148,180,255,0.08)';

const LAYER_LABELS = {
  towers: ['Tower sites', 'OpenCelliD 2023 · UN Geoportal', '#22d3ee'],
  datacenters: ['Data centres', 'public sources, 2026', '#fbbf24'],
  cables: ['Subsea cables', 'TeleGeography · landing stations', '#7dd3fc'],
  backbone: ['Backbone links', 'illustrative', '#fde68a'],
  heat: ['EMF heatmap', 'simulated data', '#fb923c'],
  boundaries: ['Wilayat boundaries', '61 wilayats · 11 governorates', '#5b7bb5'],
  buildings: ['3D buildings', 'every building in Oman · from zoom 13', '#64748b'],
};
const SOLO_KEYS = new Set(['towers', 'datacenters', 'cables', 'backbone', 'heat']);
const TERRAIN_LABELS = {
  terrain: ['3D terrain', 'AWS Terrain Tiles', '#94a3b8'],
  relief: ['Terrain colours', 'elevation + sea depth', '#d9a066'],
  contours: ['Contour lines', 'generated from the DEM', '#f5e6c8'],
  satellite: ['Satellite imagery', 'Esri World Imagery', '#4ade80'],
  night: ['City lights at night', 'NASA Black Marble 2016', '#fde047'],
};
const SOLO_NAMES = { towers: 'Tower sites', datacenters: 'Data centres', cables: 'Subsea cables', backbone: 'Backbone links', heat: 'EMF heatmap' };

export function initUI(a) {
  app = a;
  buildKPIs();
  buildControls();
  buildTimeline();
  buildSearch();
  wireToolbar();
  buildAbout();
  renderLegend();
  renderSolo();
  $('#detailClose').addEventListener('click', () => app.select(null));
  $('#soloClear').addEventListener('click', () => { app.setSolo(null); if (['dclist', 'cablelist'].includes(app.state.selected?.kind)) app.select(null); });
}

/* ------------------------------------------------------------------ KPIs (click = show only) */
function buildKPIs() {
  const { D } = app;
  countUp($('#kSites'), D.sites.length);
  countUp($('#kCells'), D.sites.reduce((a, s) => a + s.cells, 0));
  countUp($('#kDCs'), D.dcs.length);
  countUp($('#kCables'), D.cables.cables.length);
  $$('#kpis [data-solo]').forEach((b) => b.addEventListener('click', () => {
    const key = b.dataset.solo;
    const on = app.state.solo !== key;
    app.setSolo(on ? key : null);
    if (!on) { if (['dclist', 'cablelist', 'insights'].includes(app.state.selected?.kind)) app.select(null); return; }
    if (key === 'datacenters') { app.select({ kind: 'dclist' }); app.fitDCs(); }
    else if (key === 'cables') { app.select({ kind: 'cablelist' }); app.fitCables(); }
    else app.showInsights();
  }));
}
function countUp(el, n) {
  const t0 = performance.now();
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / 1600);
    el.textContent = fmt(Math.round(n * (1 - Math.pow(1 - k, 3))));
    if (k < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

/** Pill + KPI state for "show only" mode. */
export function renderSolo() {
  const s = app.state.solo;
  const pill = $('#soloPill');
  pill.classList.toggle('on', !!s);
  if (s) $('#soloName').textContent = SOLO_NAMES[s] || s;
  $$('#kpis [data-solo]').forEach((b) => b.classList.toggle('on', b.dataset.solo === s));
  $$('#toggles .only').forEach((b) => b.classList.toggle('on', b.dataset.only === s));
  document.body.classList.toggle('solo', !!s);
}

/* ------------------------------------------------------------------ controls */
function buildControls() {
  const { state, D } = app;
  seg('#segView', (v) => app.setView(v));
  seg('#segColor', (v) => app.setColor(v));

  const opBox = $('#chipsOps');
  OPERATORS.forEach((op, k) => {
    const n = D.sites.filter((s) => s.opMask & (1 << k)).length;
    opBox.append(chip(op.name, op.color, n, state.ops.has(op.mnc), (on) => app.toggleOp(op.mnc, on)));
  });
  refreshTechChips();

  const mkToggle = (key, [label, sub, c], soloable) => {
    const row = document.createElement('div');
    row.className = 'tog';
    row.innerHTML = `<label><input type="checkbox" data-key="${key}" ${state.layers[key] ? 'checked' : ''}/><span class="sw"></span>
      <span class="lbl">${label}<small>${sub}</small></span></label>
      ${soloable ? `<button class="only" data-only="${key}" title="Show only ${esc(label.toLowerCase())}">only</button>` : ''}<span class="dot" style="--c:${c}"></span>`;
    row.querySelector('input').addEventListener('change', (e) => app.toggleLayer(key, e.target.checked));
    row.querySelector('.only')?.addEventListener('click', () => {
      app.setSolo(key);
      if (app.state.solo === 'datacenters') app.fitDCs();
    });
    return row;
  };
  $('#viewToggles').append(mkToggle('fly', ['Fly to what I click', 'zooms into a 3D close-up', '#a78bfa'], false));
  const tg = $('#toggles');
  const bldSub = state.bld?.url ? `Overture Maps ${state.bld.release ? state.bld.release.replace(/\.\d+$/, '') : ''} · from zoom ${BUILDINGS_MINZOOM}` : `OpenStreetMap · from zoom ${BUILDINGS_MINZOOM}`;
  for (const [key, def] of Object.entries(LAYER_LABELS)) {
    tg.append(mkToggle(key, key === 'buildings' ? [def[0], bldSub, def[2]] : def, SOLO_KEYS.has(key)));
    if (key === 'buildings') {
      const s = document.createElement('div');
      s.className = 'seg mini';
      s.id = 'segBld';
      s.setAttribute('aria-label', 'Building colours');
      s.innerHTML = `<span class="seg-l">Buildings by</span><button data-v="height" class="on">Height</button><button data-v="source">Data source</button>`;
      tg.append(s);
      seg('#segBld', (v) => app.setBuildingMode(v));
    }
  }
  const tt = $('#terrainToggles');
  for (const [key, def] of Object.entries(TERRAIN_LABELS)) tt.append(mkToggle(key, def, false));

  const rs = $('#segRelief');
  rs.innerHTML = Object.entries(RELIEF).map(([k, r]) => `<button data-v="${k}" class="${k === state.relief ? 'on' : ''}"><i style="background:linear-gradient(90deg,${r.ramp.join(',')})"></i>${r.label}</button>`).join('');
  seg('#segRelief', (v) => app.setRelief(v));

  const ex = $('#exag');
  ex.addEventListener('input', () => { $('#exagOut').textContent = `${(+ex.value).toFixed(1)}×`; app.setExag(+ex.value); });

  $('#controlsToggle').addEventListener('click', () => {
    const c = $('#controls');
    if (window.matchMedia('(max-width: 900px)').matches) c.classList.toggle('forced-open');
    else c.classList.toggle('collapsed');
  });
}

/** Re-sync every layer checkbox with state.layers. */
export function syncToggles() {
  $$('#controls input[data-key]').forEach((i) => { i.checked = !!app.state.layers[i.dataset.key]; });
  $('#segRelief').classList.toggle('dim', !app.state.layers.relief);
  $('#segBld')?.classList.toggle('dim', !app.state.layers.buildings);
}

export function refreshTechChips() {
  const { state, D } = app;
  const box = $('#chipsTech');
  box.innerHTML = '';
  TECHS.forEach((t, k) => {
    const n = D.sites.filter((s) => s.techMask[state.yi] & (1 << k)).length;
    const el = chip(t.key + (k === 3 ? '*' : ''), t.color, n, state.techs.has(k), (on) => app.toggleTech(k, on));
    el.title = k === 3 ? '5G upgrades are simulated (not in the OpenCelliD 2023 layer)' : `${t.radio} · ${t.band}`;
    box.append(el);
  });
}

function seg(sel, cb) {
  const el = $(sel);
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    $$('button', el).forEach((x) => x.classList.toggle('on', x === b));
    cb(b.dataset.v);
  });
}
export function setSeg(sel, v) { $$(`${sel} button`).forEach((x) => x.classList.toggle('on', x.dataset.v === v)); }

function chip(label, color, count, on, cb) {
  const el = document.createElement('button');
  el.className = 'chip' + (on ? ' on' : '');
  el.style.setProperty('--c', rgb(color));
  el.innerHTML = `<i></i>${esc(label)} <small>${fmt(count)}</small>`;
  el.addEventListener('click', () => { el.classList.toggle('on'); cb(el.classList.contains('on')); });
  return el;
}

/* ------------------------------------------------------------------ timeline */
let playTimer = null;
function buildTimeline() {
  const { state } = app;
  const ticks = $('#ticks');
  YEARS.forEach((y) => { const s = document.createElement('span'); s.textContent = `’${String(y).slice(2)}`; ticks.append(s); });
  const yr = $('#year');
  yr.addEventListener('input', () => app.setYear(+yr.value));
  $('#play').addEventListener('click', () => togglePlay());
  drawSpark();
  window.addEventListener('resize', drawSpark);
  updateTimeline(state.year);
}
export function togglePlay(force) {
  const btn = $('#play');
  const on = force ?? !playTimer;
  if (!on) { clearInterval(playTimer); playTimer = null; btn.classList.remove('on'); return; }
  btn.classList.add('on');
  if (app.state.year === YEARS[YEARS.length - 1]) app.setYear(YEARS[0]);
  playTimer = setInterval(() => {
    const y = app.state.year >= YEARS[YEARS.length - 1] ? YEARS[0] : app.state.year + 1;
    app.setYear(y);
  }, 1150);
}
export function updateTimeline(year) {
  $('#year').value = year;
  $('#yearOut').textContent = year;
  $$('#ticks span').forEach((s, i) => s.classList.toggle('cur', YEARS[i] === year));
  const n = app.D.national[YEARS.indexOf(year)];
  $('#tlStat').innerHTML = `mean <b>${n.mean.toFixed(2)} V/m</b> · p95 <b>${n.p95.toFixed(2)}</b> · 5G sites <b>${fmt(n.nr)}</b>* · audits <b>${fmt(n.audits)}</b>`;
  drawSpark();
}
function drawSpark() {
  const cv = $('#spark');
  const w = cv.clientWidth, h = cv.clientHeight;
  if (!w) return;
  const dpr = window.devicePixelRatio || 1;
  cv.width = w * dpr; cv.height = h * dpr;
  const ctx = cv.getContext('2d');
  ctx.scale(dpr, dpr);
  const nat = app.D.national;
  const maxM = Math.max(...nat.map((n) => n.mean)) * 1.15;
  const maxNr = Math.max(...nat.map((n) => n.nr)) || 1;
  const x = (i) => (i / (nat.length - 1)) * w;
  nat.forEach((n, i) => {
    const bh = (n.nr / maxNr) * (h - 6);
    ctx.fillStyle = YEARS[i] === app.state.year ? 'rgba(232,121,249,.55)' : 'rgba(232,121,249,.18)';
    ctx.fillRect(x(i) - 4, h - bh, 8, bh);
  });
  const grad = ctx.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, 'rgba(56,189,248,.35)'); grad.addColorStop(1, 'rgba(56,189,248,0)');
  ctx.beginPath();
  nat.forEach((n, i) => { const y = h - (n.mean / maxM) * (h - 4); i ? ctx.lineTo(x(i), y) : ctx.moveTo(x(i), y); });
  ctx.strokeStyle = 'rgba(125,211,252,.9)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.lineTo(w, h); ctx.lineTo(0, h); ctx.closePath(); ctx.fillStyle = grad; ctx.fill();
}

/* ------------------------------------------------------------------ legend */
const STRUCT_ICONS = [
  '<svg viewBox="0 0 16 18"><path d="M3 17 L6.5 3 H9.5 L13 17 M4.2 12 H11.8 M5.3 7.5 H10.7 M4.2 12 L10.7 7.5 M11.8 12 L5.3 7.5" /></svg>',
  '<svg viewBox="0 0 16 18"><path d="M7 17 L7.5 3 H8.5 L9 17 Z M5 4 H11" /></svg>',
  '<svg viewBox="0 0 16 18"><path d="M2 17 V9 H14 V17 M8 9 V2 M6 3 H10" /></svg>',
  '<svg viewBox="0 0 16 18"><path d="M8 17 V5 M8 5 Q4 3 1.5 7 M8 5 Q12 3 14.5 7 M8 5 Q5 1 3 2 M8 5 Q11 1 13 2" /></svg>',
  '<svg viewBox="0 0 16 18"><path d="M8 17 V1 M8 4 L1 17 M8 4 L15 17 M8 10 L3 17 M8 10 L13 17" /></svg>',
];
export function renderLegend() {
  const { state } = app;
  const rows = [];
  const towersOn = state.layers.towers && (!state.solo || state.solo === 'towers');
  if (towersOn) {
    if (state.view === 'hex') {
      rows.push(`<h5>Density · ${state.color === 'emf' ? 'mean EMF' : 'cells observed'}</h5>`);
      rows.push(state.color === 'emf'
        ? '<div class="ramp"></div><div class="ramp-l"><span>low</span><span>high</span></div>'
        : '<div class="ramp" style="background:linear-gradient(90deg,#0e7490,#38bdf8,#818cf8,#e879f9)"></div><div class="ramp-l"><span>few</span><span>many</span></div>');
      rows.push('<div class="row hint">Click a hexagon to list its towers</div>');
    } else if (state.color === 'operator') {
      rows.push(`<h5>${state.view === 'models' ? 'Antennas · operator' : 'Operator'}</h5>`);
      OPERATORS.forEach((o) => rows.push(`<div class="row"><i style="--c:${rgb(o.color)}"></i>${o.name}</div>`));
      rows.push(`<div class="row"><i style="--c:rgb(192,132,252)"></i>${state.view === 'models' ? 'Shared site (mixed antennas)' : 'Shared site (2+ operators)'}</div>`);
    } else if (state.color === 'tech') {
      rows.push('<h5>Highest technology</h5>');
      TECHS.forEach((t, k) => rows.push(`<div class="row"><i style="--c:${rgb(t.color)}"></i>${t.key} ${t.radio}${k === 3 ? ' <span style="color:var(--dim)">(simulated)</span>' : ''}</div>`));
    } else {
      rows.push(`<h5>EMF ${state.year} · % of ICNIRP limit</h5>`);
      rows.push('<div class="ramp"></div><div class="ramp-l"><span>0.4%</span><span>1.2</span><span>3</span><span>7</span><span>16%+</span></div>');
      rows.push('<div class="ramp-l" style="margin-top:2px"><span>0.17</span><span>0.5</span><span>1.2</span><span>2.9</span><span>6.6 V/m</span></div>');
    }
    if (state.view === 'models') {
      rows.push(`<div class="row models" title="Structure types are simulated">${STRUCTS.map((st, i) => `<span title="${st.name}">${STRUCT_ICONS[i]}</span>`).join('')}<small>lattice · pole · roof · palm · guyed</small></div>`);
      rows.push('<div class="row"><i class="dot" style="--c:#ff4b3e"></i>Aviation light (≥ 45 m)</div>');
    }
    if (state.view === 'spikes') rows.push('<div class="row hint">Column height: ' + (state.color === 'emf' ? 'EMF level' : 'cells observed') + '</div>');
  }
  const extra = [];
  const on = (k) => state.layers[k] && (!state.solo || state.solo === k);
  if (on('datacenters')) {
    extra.push('<div class="row click" data-solo="datacenters" title="Show only data centres"><i class="line" style="--c:#fbbf24;width:3px;height:14px"></i>Data centre</div>');
    extra.push('<div class="row click" data-solo="datacenters"><i class="line" style="--c:#fda4af;width:3px;height:14px"></i>Building · <i class="line" style="--c:#a78bfa;width:3px;height:14px"></i>planned</div>');
  }
  if (on('cables')) {
    extra.push('<div class="row click" data-solo="cables" title="Show only subsea cables"><i class="line" style="--c:#7dd3fc"></i>Subsea cable</div>');
    extra.push('<div class="row click" data-solo="cables"><i class="ring" style="--c:#38bdf8"></i>Landing station</div>');
  }
  if (on('backbone')) extra.push('<div class="row click" data-solo="backbone"><i class="line" style="--c:#fde68a"></i>Backbone (illustr.)</div>');
  if (state.layers.buildings && !state.solo) {
    const selSite = state.selected?.kind === 'site' ? app.D.sites[state.selected.i] : null;
    if (selSite) {
      extra.push(`<h5 style="margin-top:8px">Buildings · distance from ${esc(selSite.id)}</h5><div class="ramp" style="background:linear-gradient(90deg,${NEAR_STOPS.map(([, c]) => c).join(',')})"></div><div class="ramp-l">${NEAR_STOPS.map(([m]) => `<span>${m}</span>`).join('')}<span>m</span></div>`);
    } else if (state.bldMode === 'source') {
      extra.push('<h5 style="margin-top:8px">Buildings · footprint source</h5>');
      BLD_SOURCES.slice(0, state.bld?.url ? 4 : 1).forEach(([, label, c]) => extra.push(`<div class="row"><i style="--c:${c}"></i>${esc(label)}</div>`));
    } else {
      extra.push(`<h5 style="margin-top:8px">Buildings · height</h5><div class="ramp" style="background:linear-gradient(90deg,${BLD_RAMP.slice(0, 6).map(([, c]) => c).join(',')})"></div><div class="ramp-l"><span>0</span><span>12</span><span>25</span><span>50</span><span>100 m</span></div>`);
      extra.push('<div class="row hint">Estimated where the data has no height</div>');
    }
  }
  if (state.layers.relief && !state.layers.satellite) {
    const r = RELIEF[state.relief];
    extra.push(`<h5 style="margin-top:8px">Elevation · ${r.label}</h5><div class="ramp" style="background:linear-gradient(90deg,${r.ramp.join(',')})"></div><div class="ramp-l">${r.labels.map((l) => `<span>${l}</span>`).join('')}</div>`);
  }
  if (extra.length) extra.unshift('<h5>Infrastructure</h5>');
  const lg = $('#legend');
  lg.innerHTML = `<div class="col">${rows.join('')}</div><div class="col">${extra.join('')}</div>`;
  lg.style.display = rows.length || extra.length ? '' : 'none';
  $$('[data-solo]', lg).forEach((el) => el.addEventListener('click', () => app.setSolo(el.dataset.solo)));
  requestAnimationFrame(() => document.documentElement.style.setProperty('--legend-h', `${lg.offsetHeight || 0}px`));
}

/* ------------------------------------------------------------------ search */
let searchIndex = [];
function norm(s) { return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }
function buildSearch() {
  const { D } = app;
  const idx = [];
  D.sites.forEach((s) => idx.push({ k: norm(s.id) + ' ' + norm(s.id.replace('-', '')), label: s.id, sub: `Tower · ${s.placeName ? 'near ' + s.placeName + ', ' : ''}${s.wilName}`, ico: 'TW', rank: 3, go: () => app.select({ kind: 'site', i: s.i }, true) }));
  D.dcs.forEach((d) => idx.push({ k: norm(`${d.name} ${d.operator} ${d.town}`), label: d.name, sub: `Data centre · ${d.town}`, ico: 'DC', rank: 0, go: () => app.select({ kind: 'dc', i: d.i }, true) }));
  D.cables.cables.forEach((c) => idx.push({ k: norm(c.name), label: c.name, sub: `Subsea cable · ${c.planned ? 'planned' : 'RFS ' + c.rfsYear}`, ico: 'SC', rank: 1, go: () => app.select({ kind: 'cable', id: c.id }, true) }));
  D.landingPointsOman.forEach((l) => idx.push({ k: norm(l.name + ' landing station cls'), label: `${l.short} landing station`, sub: `${l.cables.length} cables`, ico: 'LS', rank: 1, go: () => app.select({ kind: 'lp', id: l.id }, true) }));
  D.wilayats.features.forEach((f) => idx.push({ k: norm(f.properties.name + ' wilayat'), label: f.properties.name, sub: `Wilayat · ${f.properties.gov} · ${fmt(f.properties.sites)} sites`, ico: 'WL', rank: 1, go: () => app.selectWilayat(f.properties.wi, true) }));
  D.meta.govs.forEach((g, gi) => {
    const n = D.sites.filter((s) => s.gov === gi).length;
    idx.push({ k: norm(g.name + ' governorate'), label: g.name, sub: `Governorate · ${fmt(n)} sites`, ico: 'GV', rank: 0, go: () => app.selectGov(gi, true) });
  });
  D.places.forEach(([name, lon, lat, pop, code]) => idx.push({ k: norm(name), label: name, sub: `Place${pop ? ' · pop. ' + fmt(pop) : ''}`, ico: 'PL', rank: code === 'PPLC' || code.startsWith('PPLA') ? 1 : pop > 0 ? 2 : 4, pop, go: () => app.flyTo([lon, lat], CLOSE_UP.place.zoom, { pitch: CLOSE_UP.place.pitch }) }));
  searchIndex = idx;

  const input = $('#searchInput'), list = $('#searchResults');
  let results = [], active = 0;
  const render = () => {
    list.innerHTML = results.map((r, i) => `<li class="${i === active ? 'active' : ''}" data-i="${i}"><span class="ico">${r.ico}</span><span class="t"><b>${esc(r.label)}</b><span>${esc(r.sub)}</span></span></li>`).join('');
    list.classList.toggle('open', results.length > 0);
  };
  input.addEventListener('input', () => {
    const q = norm(input.value);
    active = 0;
    if (q.length < 2) { results = []; render(); return; }
    const scored = [];
    for (const it of searchIndex) {
      const p = it.k.indexOf(q);
      if (p < 0) continue;
      const score = (p === 0 ? 0 : it.k.includes(' ' + q) ? 1 : 2) * 10 + it.rank - (it.pop ? Math.min(3, Math.log10(it.pop + 1) / 2) : 0);
      scored.push([score, it]);
      if (scored.length > 4000) break;
    }
    scored.sort((a, b) => a[0] - b[0]);
    results = scored.slice(0, 9).map((x) => x[1]);
    render();
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(results.length - 1, active + 1); render(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); render(); e.preventDefault(); }
    else if (e.key === 'Enter' && results[active]) { pick(results[active]); }
    else if (e.key === 'Escape') { input.value = ''; results = []; render(); input.blur(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(results[+li.dataset.i]); } });
  input.addEventListener('blur', () => setTimeout(() => list.classList.remove('open'), 120));
  input.addEventListener('focus', () => results.length && list.classList.add('open'));
  const pick = (r) => { r.go(); input.value = r.label; results = []; render(); input.blur(); };
  window.addEventListener('keydown', (e) => {
    if (e.key === '/' && document.activeElement !== input && !e.ctrlKey) { e.preventDefault(); input.focus(); }
  });
}

/* ------------------------------------------------------------------ toolbar + about */
function wireToolbar() {
  $('#btnReset').addEventListener('click', () => app.home());
  $('#btnInsights').addEventListener('click', () => app.showInsights());
  $('#btnTour').addEventListener('click', () => app.tour());
  $('#btnAbout').addEventListener('click', () => $('#about').showModal());
  $('#aboutClose').addEventListener('click', () => $('#about').close());
  $('#about').addEventListener('click', (e) => { if (e.target.id === 'about') $('#about').close(); });
}

function buildAbout() {
  const { D } = app;
  const dcSrc = [...D.dcs, ...D.dcPipeline].flatMap((d) => d.sources || []).filter((s, i, a) => a.findIndex((x) => x.url === s.url) === i);
  $('#aboutBody').innerHTML = `
    <div class="d-kicker">About this map</div>
    <h2>Oman telecom infrastructure in 3D</h2>
    <p>Tower sites, data centres and subsea cables across the Sultanate, with an EMF exposure history for every site.</p>
    <p class="warnbox"><b>Simulated data.</b> Every EMF measurement, the 5G upgrades, and each site's structure type, height, sector azimuths, backhaul, power system and equipment layout are synthetic demo values generated by <code>scripts/build_data.py</code> and the app. They do not come from TRA, any operator or any real audit. Tower locations, operators, radio technologies and cell IDs come from the real OpenCelliD observations.</p>
    <h3>3D models</h3>
    <p>Each tower is drawn as a procedural 3D model of its (simulated) structure type: lattice tower, monopole, rooftop mast, camouflaged palm or guyed mast. Up close you see the sector antennas pointing at the sector azimuths, 5G units, the microwave dish aimed at the nearest hub, one equipment cabinet per operator, guy wires and aviation lights. Models are drawn 2.2× real size up close and are enlarged further when you zoom out. Each data centre has its own model at true size, based on public photos or renderings where they exist (Ooredoo Sohar and Bawshar, KOM4, Omantel's Ruwi tower, Datamount Al Bandar, Equinix MC1, Cloud Acropolis, the Exahertz and Green Data City mining yards) and on published sizes and descriptions otherwise; each panel says which. They stand at the ~1 km generalised location, so the real buildings under them are hidden. Landing stations are generic models.</p>
    <h3>Buildings: real footprints, mostly estimated heights</h3>
    <p>Every building in Oman comes from the <a href="https://docs.overturemaps.org/guides/buildings/" target="_blank" rel="noopener">Overture Maps buildings theme</a>${app.state.bld?.release ? ` (release ${esc(app.state.bld.release)})` : ''}, streamed as PMTiles. It merges OpenStreetMap with AI-traced footprints from Microsoft, Google and Esri. In Oman most footprints have no height. Those use the floor count when OpenStreetMap has one; otherwise they get an estimate from the building type, or 1–3 floors when the type is unknown. Each building's panel says which. If Overture can't be reached, the map falls back to the OpenStreetMap buildings in the basemap. Licence: ODbL.</p>
    <h3>Tower sites: real, estimated</h3>
    <ul>
      <li><a href="https://geoportal.un.org/arcgis/apps/mapviewer/index.html?layers=3facd927f58840fc8f14b9140c6f72bc" target="_blank" rel="noopener">UN Geoportal: “Oman Cell Towers (OpenCelliD) 2023”</a>. 60,182 records, which become ${fmt(D.sites.reduce((a, s) => a + s.cells, 0))} unique Omani cells after removing duplicates and 212 UAE (MCC 424) records.</li>
      <li>Each operator's cells within ${D.meta.clusterRadiusM} m are grouped into one site. Sites of different operators within ${D.meta.colocationM} m are merged into one shared (co-located) site. The result is ${fmt(D.sites.length)} estimated sites. OpenCelliD positions are crowdsourced estimates, so a site can be off by a few hundred metres, and one real mast can split into two estimated sites or two can merge into one.</li>
      <li>Operator from the MNC code: 422-02 Omantel, 422-03 Ooredoo, 422-06 Vodafone Oman. OpenCelliD data © OpenCelliD contributors, CC BY-SA 4.0.</li>
    </ul>
    <h3>Data centres: public sources</h3>
    <p>${D.dcs.length} mapped facilities (${D.dcs.filter((d) => d.status === 'operational').length} operational) plus ${D.dcPipeline.length} announced projects with no disclosed site. Sources are operator pages, press releases, DCD, Oman Observer, PeeringDB, OpenStreetMap and archived directory listings, checked in November 2026. Oman Data Park now trades as <b>Otech</b>, renamed in Feb 2026.</p>
    <p class="note">All facility coordinates are rounded to about 1 km. Directories stopped publishing exact data-centre sites after the 2026 strikes on Omani infrastructure, and 1 km is enough for this map. Facilities marked approximate show a town or campus centroid. Each panel says which.</p>
    <details class="more"><summary>${dcSrc.length} data-centre sources</summary><ul>${dcSrc.map((s) => `<li><a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join('')}</ul></details>
    <h3>Other layers</h3>
    <ul>
      <li>Subsea cables and landing points: <a href="https://www.submarinecablemap.com" target="_blank" rel="noopener">TeleGeography Submarine Cable Map</a> (CC BY-NC-SA 3.0).</li>
      <li>Boundaries: <a href="https://www.geoboundaries.org" target="_blank" rel="noopener">geoBoundaries</a> OMN ADM0/ADM2 (ODbL). Wilayats are grouped into the 11 current governorates.</li>
      <li>Place names: <a href="https://www.geonames.org" target="_blank" rel="noopener">GeoNames</a> (CC BY 4.0). Terrain, hillshade and contours: the Copernicus GLO-30 elevation model (30 m) served by <a href="https://mapterhorn.com/attribution" target="_blank" rel="noopener">Mapterhorn</a>, with AWS Terrain Tiles as a fallback. The sea-floor colours come from AWS Terrain Tiles (SRTM, GMTED2010, ETOPO1), which include bathymetry.</li>
      <li>City lights: <a href="https://earthobservatory.nasa.gov/features/NightLights" target="_blank" rel="noopener">NASA Black Marble</a> (VIIRS, 2016) via NASA GIBS. Contours: <a href="https://github.com/onthegomap/maplibre-contour" target="_blank" rel="noopener">maplibre-contour</a>.</li>
      <li>Basemap © <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a> © OpenStreetMap contributors. Imagery © Esri, Maxar, Earthstar Geographics.</li>
    </ul>
    <h3>EMF model (simulated)</h3>
    <p>For each site and year, field strength is the root-sum-square of per-carrier contributions from 2G (900 MHz), 3G (2100 MHz), 4G (1800 MHz) and 5G (3.5 GHz). Each contribution scales with structure type, urban density and carrier count, plus traffic trends (2G and 3G fading, 4G and 5G ramping up) and noise. About 22% of sites have no audit in 2020. The percentages compare against the strictest ICNIRP 2020 general-public reference level, ${LIMIT_STRICT} V/m at 900 MHz.</p>`;
}

/* ------------------------------------------------------------------ panels */
function destroyCharts() { charts.forEach((c) => c.destroy()); charts = []; }
let savedScroll = null;
export function rememberScroll() { savedScroll = $('#detailBody').scrollTop; }
export function restoreScroll() { if (savedScroll != null) $('#detailBody').scrollTop = savedScroll; savedScroll = null; }

export function openPanel(html) {
  destroyCharts();
  const body = $('#detailBody');
  body.innerHTML = html;
  body.scrollTop = 0;
  $('#detail').classList.add('open');
  document.body.classList.add('panel-open');
  wireNav(body);
  $$('[data-orbit]', body).forEach((b) => b.addEventListener('click', () => app.orbit()));
}

/* camera buttons shared by the panels */
const ICON_3D = '<svg viewBox="0 0 24 24"><path d="M12 2l3 7h7l-5.5 4.5L18 21l-6-4-6 4 1.5-7.5L2 9h7z"/></svg>';
const orbitBtn = () => '<button class="btn" data-orbit title="Slowly circle the camera around it (drag or scroll to stop)"><svg viewBox="0 0 24 24"><path d="M4.5 9.5A8 8 0 0 1 19 7M19.5 14.5A8 8 0 0 1 5 17M19 3v4h-4M5 21v-4h4"/></svg><span>Orbit</span></button>';
/** Reflect the orbit state on the panel's Orbit button. */
export function setOrbiting(on) {
  $$('[data-orbit]').forEach((b) => { b.classList.toggle('primary', on); const s = $('span', b); if (s) s.textContent = on ? 'Stop orbit' : 'Orbit'; });
}

/* buildings counted around a tower or building (filled in once the tiles are read) */
const aroundCells = (c, self = 0) => [['≤ 100 m', 0], ['≤ 250 m', 1], ['≤ 500 m', 2]]
  .map(([l, k]) => { const n = c ? Math.max(0, c[k] - self) : 0; return cellBox(l, c ? `${fmt(n)} <small>building${n === 1 ? '' : 's'}</small>` : '<span class="wait">counting…</span>'); }).join('');
const aroundBlock = (sel, title) => (app.state.bld?.url
  ? `<div class="sub-h">${title} <span class="tag real">Overture Maps</span></div><div class="grid3" id="bldAround">${aroundCells(sel?.around, sel?.kind === 'bld' ? 1 : 0)}</div>`
  : '');
export function updateBuildingsAround(sel, c) {
  const el = $('#bldAround');
  if (el && app.state.selected === sel) el.innerHTML = aroundCells(c, sel.kind === 'bld' ? 1 : 0);
}
export function closePanel() {
  destroyCharts();
  $('#detail').classList.remove('open');
  document.body.classList.remove('panel-open');
}

/** Sticky section navigation: jump to a section, highlight the one in view. */
const nav = (items) => `<nav class="secnav">${items.filter(Boolean).map(([id, label, n]) => `<button data-sec="${id}">${label}${n != null ? ` <small>${fmt(n)}</small>` : ''}</button>`).join('')}</nav>`;
function wireNav(body) {
  const btns = $$('.secnav button', body);
  if (!btns.length) return;
  const navEl = $('.secnav', body);
  btns.forEach((b) => b.addEventListener('click', () => {
    const t = $(`#${b.dataset.sec}`, body);
    if (t) body.scrollTo({ top: t.offsetTop - navEl.offsetHeight - 8, behavior: 'smooth' });
  }));
  const spy = () => {
    const y = body.scrollTop + navEl.offsetHeight + 24;
    let cur = btns[0];
    for (const b of btns) { const t = $(`#${b.dataset.sec}`, body); if (t && t.offsetTop <= y) cur = b; }
    btns.forEach((b) => b.classList.toggle('on', b === cur));
  };
  body.onscroll = spy;
  spy();
}

const techBadge = (k, on = true) => `<span class="tech ${on ? '' : 'off'}" style="--c:${rgb(TECHS[k].color)}">${TECHS[k].key}</span>`;
const cellBox = (label, value) => `<div class="cell"><span>${label}</span><b>${value}</b></div>`;
const latLon = (lon, lat) => `${Math.abs(lat).toFixed(4)}°${lat >= 0 ? 'N' : 'S'}, ${Math.abs(lon).toFixed(4)}°${lon >= 0 ? 'E' : 'W'}`;
const plural = (n, w, p = w + 's') => `${fmt(n)} ${n === 1 ? w : p}`;
const bars = (items, max) => `<div class="bars">${items.map((it) => `<div class="bar-row" ${it.attr || 'style="cursor:default"'}><span>${it.label}</span><div class="track"><i style="width:${max ? (it.v / max) * 100 : 0}%;${it.color ? `background:${it.color}` : ''}"></i></div><b>${fmt(it.v)}</b></div>`).join('')}</div>`;

/** Simulated power system, derived from area type and backhaul. */
export function powerOf(s) {
  if (s.backhaul === 2 || s.cls === 4) return { key: 'hybrid', label: 'Solar–diesel hybrid', note: 'off-grid · ~24 h battery' };
  if (s.cls === 3) return { key: 'genset', label: 'Grid + generator', note: 'standby diesel · ~8 h battery' };
  return { key: 'grid', label: 'Grid + battery backup', note: s.cls <= 1 ? '~4 h battery' : '~6 h battery' };
}

export function renderSite(s) {
  const { state, D } = app;
  const yi = state.yi;
  const m = s.emfRaw[yi];
  const eNow = s.emf[yi];
  const pct = pctOfLimit(eNow);
  const tm = s.techMask[yi];
  const dc = D.dcs[s.nearestDC];
  const az = Array.from({ length: s.sectors }, (_, k) => `${Math.round((s.az0 + (k * 360) / s.sectors) % 360)}°`).join(' / ');
  const shared = s.ops.length > 1;
  const nrOn = !!(s.nrYear && s.nrYear <= state.year);
  const power = powerOf(s);
  const hub = dc ? { name: dc.nearestLabel, km: s.nearestDCkm } : null;
  const opRows = s.ops.map(({ op, c }) => `<div class="op-row" style="--c:${rgb(op.color)}"><i></i><div><b>${op.name}</b><div class="d-sub" style="font-size:11px">MNC 422-0${op.mnc} · ${c[0] + c[1] + c[2]} cells</div></div>
      <div class="techs">${[0, 1, 2].map((k) => (c[k] ? `<span class="tech" style="--c:${rgb(TECHS[k].color)}">${TECHS[k].key}×${c[k]}</span>` : '')).join('')}</div></div>`).join('');
  const rows = YEARS.map((y, i) => {
    const r = s.emfRaw[i];
    if (!r) return `<tr class="${i === yi ? 'cur' : ''}"><td>${y}</td><td class="na" colspan="4">no audit this year</td></tr>`;
    return `<tr class="${i === yi ? 'cur' : ''}"><td>${y}</td><td>${doyToDate(y, r[2]).slice(5)}</td><td>${(r[0] / 100).toFixed(2)}</td><td>${(r[1] / 100).toFixed(2)}</td><td>${r[3]} m</td></tr>`;
  }).join('');
  const shares = s.shares;
  const nrBadge = s.nrYear ? `<span class="badge sim" style="--c:#e879f9">5G since ${s.nrYear} · sim.</span>` : '';
  // base stations inside the site, per operator, inferred from the observed cells
  const bsRows = s.ops.map(({ op, c }) => {
    const nodes = [0, 1, 2].filter((k) => c[k]).map((k) => `<span class="node" style="--c:${rgb(TECHS[k].color)}"><b>${TECHS[k].node}</b> ${TECHS[k].key} · ${plural(c[k], 'cell')}${k === 2 ? ` <em data-enb="${op.mnc}"></em>` : ''}</span>`);
    if (nrOn) nodes.push(`<span class="node sim" style="--c:${rgb(TECHS[3].color)}"><b>gNodeB</b> 5G · simulated</span>`);
    return `<div class="bs-row" style="--c:${rgb(op.color)}"><div class="bs-op"><i></i>${op.name}</div><div class="bs-nodes">${nodes.join('')}</div></div>`;
  }).join('');
  const backhaul = s.backhaul === 1
    ? `Microwave dish aimed at ${hub ? `${esc(hub.name)} (${hub.km.toFixed(0)} km, bearing ${Math.round(s.hubBearing ?? 0)}°)` : 'the nearest hub'}`
    : s.backhaul === 2 ? 'VSAT dish to a geostationary satellite' : `Fibre${hub ? ` toward ${esc(hub.name)}` : ''}`;

  openPanel(`
    <div class="d-kicker"><span>Tower site</span><span style="color:var(--dim)">·</span><span>${esc(s.govName)}</span></div>
    <div class="d-title mono">${s.id}</div>
    <div class="d-sub">${s.placeName ? `Near <b style="color:var(--text)">${esc(s.placeName)}</b> (${s.placeKm} km) · ` : ''}Wilayat <a href="#" class="lnk" data-wil="${s.wil}">${esc(s.wilName)}</a></div>
    <div class="badges">
      ${s.ops.map(({ op }) => `<span class="badge" style="--c:${rgb(op.color)}">${op.name}</span>`).join('')}
      ${shared ? '<span class="badge" style="--c:#c084fc">Shared site</span>' : ''}
      ${[0, 1, 2, 3].filter((k) => tm & (1 << k)).map((k) => techBadge(k)).join('')}
      ${nrBadge}
    </div>
    ${nav([['s-emf', 'Exposure'], ['s-inside', 'Inside'], ['s-hist', 'History'], ['s-radio', 'Radio', s.cells], ['s-loc', 'Location']])}

    <div class="d-sec" id="s-emf">
      <h4>EMF exposure · ${state.year} <span class="tag simu">simulated</span></h4>
      <div class="exposure">
        <div class="exp-top">
          <div class="exp-val" style="color:${rgb(emfColor(eNow))}">${eNow.toFixed(2)}<small>V/m ${m ? 'avg' : 'carried from nearest audit'}</small></div>
          <div class="exp-pct"><b>${pct.toFixed(2)}%</b>of ICNIRP limit</div>
        </div>
        <div class="meter"><i style="left:${(meterPos(pct) * 100).toFixed(1)}%"></i></div>
        <div class="meter-scale"><span>0.1%</span><span>1%</span><span>10%</span><span>100% (limit ${LIMIT_STRICT} V/m)</span></div>
        <div class="grid2" style="margin-top:10px">
          ${cellBox('Peak (6-min max)', m ? `${(m[1] / 100).toFixed(2)} <small>V/m</small>` : '–')}
          ${cellBox('Power density', `${((eNow * eNow) / 376.73 * 1000).toFixed(2)} <small>mW/m²</small>`)}
        </div>
        <div class="compliant">Compliant with ICNIRP 2020 general-public reference levels</div>
      </div>
      ${aroundBlock(state.selected?.kind === 'site' && state.selected.i === s.i ? state.selected : null, 'Buildings around this site')}
      <div class="chart-box" style="margin-top:10px"><canvas id="cSite"></canvas></div>
    </div>

    <div class="d-sec" id="s-inside">
      <h4>Inside this site <span class="tag simu">layout simulated</span></h4>
      <div class="schem">${towerSVG(s, { yi, nrOn, hub, power })}</div>
      <div class="inside-row">
        <div class="rose">${sectorRose(s)}<span>Sector azimuths</span></div>
        <div class="grid2 tight">
          ${cellBox('Structure', `${esc(s.structName)}`)}
          ${cellBox('Height', `${s.height} <small>m</small>`)}
          ${cellBox('Sectors', `${s.sectors} <small>${az}</small>`)}
          ${cellBox('Power', `${esc(power.label)} <small>${esc(power.note)}</small>`)}
        </div>
      </div>
      <div class="sub-h">Base stations <span class="tag real">inferred from observed cells</span></div>
      <div class="bs">${bsRows}</div>
      <dl class="kv" style="margin-top:10px">
        <dt>Backhaul</dt><dd>${backhaul} <span class="tag-i">sim.</span></dd>
        <dt>Cabinets</dt><dd>${s.ops.length} at the base, one per operator${s.struct === 2 ? ' (on the roof)' : ''}</dd>
        <dt>Area type</dt><dd>${esc(s.className)}</dd>
        ${((s.struct === 0 && s.height >= 45) || s.struct === 4) ? '<dt>Marking</dt><dd>Aviation obstruction light' + (s.struct === 4 ? ', red/white bands' : '') + '</dd>' : ''}
      </dl>
      <div class="actions" style="margin-top:10px"><button class="btn primary" id="aFly">${ICON_3D}See the 3D model</button>${orbitBtn()}</div>
    </div>

    <div class="d-sec" id="s-hist">
      <h4>Measurement history 2015–2025 <span class="tag simu">simulated</span></h4>
      <div>
        <div class="d-sub" style="font-size:11px">Share of exposure by technology (2025)</div>
        <div class="shares">${shares.map((v, k) => `<i style="width:${v}%;background:${rgb(TECHS[k].color)}"></i>`).join('')}</div>
        <div class="shares-legend">${shares.map((v, k) => (v ? `<span style="--c:${rgb(TECHS[k].color)}">${TECHS[k].key} ${v}%</span>` : '')).join('')}</div>
      </div>
      <table class="mt" style="margin-top:10px"><thead><tr><th>Year</th><th>Date</th><th>Avg V/m</th><th>Peak</th><th>Distance</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="actions">
        <button class="btn" id="aCsv"><svg viewBox="0 0 24 24"><path d="M12 3v12m0 0l-4-4m4 4l4-4M4 21h16"/></svg>EMF CSV</button>
        <a class="btn" href="data/emf_measurements_simulated.csv" download><svg viewBox="0 0 24 24"><path d="M4 4h16v16H4zM4 10h16M10 4v16"/></svg>All sites CSV</a>
      </div>
    </div>

    <div class="d-sec" id="s-radio">
      <h4>Radio network <span class="tag real">observed · OpenCelliD</span></h4>
      <div class="ops">${opRows}</div>
      <div class="grid2" style="margin-top:8px">
        ${cellBox('Cells observed', `${s.cells}`)}
        ${cellBox('Measurements', fmt(s.samples))}
        ${cellBox('First observed', s.first || '–')}
        ${cellBox('Last updated', s.last || '–')}
        ${cellBox('Median cell range', `${fmt(s.range)} <small>m</small>`)}
        ${cellBox('Ground elevation', `${fmt(s.ele)} <small>m</small>`)}
      </div>
      <details class="more" id="cellsMore"><summary>All ${s.cells} cell identifiers</summary><div id="cellsList" class="note">Loading…</div></details>
    </div>

    <div class="d-sec" id="s-loc">
      <h4>Location</h4>
      <dl class="kv"><dt>Coordinates</dt><dd style="font-family:var(--mono)">${latLon(s.lon, s.lat)}</dd>
      <dt>Wilayat</dt><dd>${esc(s.wilName)}, ${esc(s.govName)} Governorate</dd>
      <dt>Nearest hub</dt><dd>${dc ? `${esc(dc.nearestLabel)} · ${s.nearestDCkm.toFixed(0)} km` : '–'}</dd>
      <dt>Position</dt><dd>Estimated from clustered cell observations</dd></dl>
    </div>
    <p class="note">The 5G status, site profile, equipment layout and EMF values are simulated and can be regenerated with <code>scripts/build_data.py</code>. Network data © OpenCelliD (CC BY-SA 4.0) via the UN Geoportal.</p>
  `);

  $('#aFly').addEventListener('click', () => app.closeUp({ kind: 'site', i: s.i }, true));
  $('#aCsv').addEventListener('click', () => downloadText(`${s.id}_emf_simulated.csv`, siteCsv(s)));
  $$('#detailBody [data-wil]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); app.selectWilayat(+a.dataset.wil, true); }));
  const cellsP = app.loadCells();
  cellsP.then((cells) => {
    if (app.state.selected?.kind !== 'site' || app.state.selected.i !== s.i) return;
    const list = cells[s.i] || [];
    for (const el of $$('#detailBody [data-enb]')) {
      const enbs = [...new Set(list.filter((c) => c[0] === 2 && String(c[1]) === el.dataset.enb).map((c) => c[3] >> 8))];
      if (enbs.length) el.textContent = `eNB ${enbs.slice(0, 3).join(', ')}${enbs.length > 3 ? '…' : ''}`;
    }
  });
  $('#cellsMore').addEventListener('toggle', async (e) => {
    if (!e.target.open) return;
    const list = (await cellsP)[s.i] || [];
    $('#cellsList').innerHTML = `<table class="mt"><thead><tr><th>Radio</th><th>MNC</th><th>LAC/TAC</th><th>Cell ID</th><th>First</th></tr></thead><tbody>${list.slice(0, 120).map((c) => {
      const radio = ['GSM', 'UMTS', 'LTE'][c[0]];
      const cid = c[0] === 2 ? `${c[3]} <span style="color:var(--dim)">(eNB ${c[3] >> 8}·${c[3] & 255})</span>` : c[3];
      return `<tr><td>${radio}</td><td>0${c[1]}</td><td>${c[2]}</td><td>${cid}</td><td>${c[9] || '–'}</td></tr>`;
    }).join('')}</tbody></table>${list.length > 120 ? `<p class="note">+${list.length - 120} more</p>` : ''}`;
  });

  // chart
  const ctx = $('#cSite');
  const avg = s.emfRaw.map((r) => (r ? r[0] / 100 : null));
  const peak = s.emfRaw.map((r) => (r ? r[1] / 100 : null));
  const g = ctx.getContext('2d').createLinearGradient(0, 0, 0, 170);
  g.addColorStop(0, 'rgba(56,189,248,.35)'); g.addColorStop(1, 'rgba(56,189,248,0)');
  const marks = [];
  if (s.lteStart && s.lteStart >= YEARS[0]) marks.push({ year: s.lteStart, label: '4G', color: rgb(TECHS[2].color) });
  if (s.nrYear) marks.push({ year: s.nrYear, label: '5G', color: rgb(TECHS[3].color) });
  charts.push(new Chart(ctx, {
    type: 'line',
    data: {
      labels: YEARS,
      datasets: [
        { label: 'Average', data: avg, borderColor: '#38bdf8', backgroundColor: g, fill: true, tension: 0.35, pointRadius: 2.5, pointBackgroundColor: '#38bdf8', spanGaps: true, borderWidth: 2 },
        { label: 'Peak', data: peak, borderColor: '#fbbf24', borderDash: [4, 3], tension: 0.35, pointRadius: 0, spanGaps: true, borderWidth: 1.5, fill: false },
      ],
    },
    options: chartOpts({
      yTitle: 'V/m',
      tooltipLabel: (c) => `${c.dataset.label}: ${c.parsed.y.toFixed(2)} V/m (${pctOfLimit(c.parsed.y).toFixed(2)}% of limit)`,
    }),
    plugins: [yearMarker(() => app.state.year, marks)],
  }));
}

function siteCsv(s) {
  const head = 'site_id,year,date,e_avg_v_m,e_peak_v_m,s_avg_mw_m2,pct_of_icnirp_e_limit,distance_m,status,note';
  const lines = YEARS.map((y, i) => {
    const r = s.emfRaw[i];
    if (!r) return `${s.id},${y},,,,,,,no_audit,SIMULATED`;
    const e = r[0] / 100;
    return [s.id, y, doyToDate(y, r[2]), e.toFixed(2), (r[1] / 100).toFixed(2), ((e * e) / 376.73 * 1000).toFixed(3), pctOfLimit(e).toFixed(2), r[3], 'compliant', 'SIMULATED'].join(',');
  });
  return [head, ...lines].join('\n');
}

function chartOpts({ yTitle, tooltipLabel, stacked = false, legend = true }) {
  return {
    responsive: true, maintainAspectRatio: false, animation: quiet ? false : { duration: 650 },
    interaction: { mode: 'index', intersect: false },
    plugins: {
      legend: { display: legend, position: 'top', align: 'end', labels: { boxWidth: 10, boxHeight: 2, padding: 8, font: { size: 10 } } },
      tooltip: { backgroundColor: 'rgba(8,12,25,.95)', borderColor: 'rgba(148,180,255,.2)', borderWidth: 1, padding: 9, titleFont: { family: 'JetBrains Mono' }, callbacks: tooltipLabel ? { label: tooltipLabel } : {} },
    },
    scales: {
      x: { grid: { display: false }, ticks: { font: { family: 'JetBrains Mono', size: 9.5 }, callback(v) { return `’${String(this.getLabelForValue(v)).slice(2)}`; } }, stacked },
      y: { beginAtZero: true, stacked, title: { display: !!yTitle, text: yTitle, font: { size: 10 } }, ticks: { font: { family: 'JetBrains Mono', size: 9.5 }, maxTicksLimit: 5 } },
    },
  };
}

function yearMarker(getYear, marks = []) {
  return {
    id: 'yearMarker',
    afterDatasetsDraw(chart) {
      const { ctx, chartArea: a, scales: { x } } = chart;
      const idx = YEARS.indexOf(getYear());
      ctx.save();
      if (idx >= 0) {
        const px = x.getPixelForValue(idx);
        ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.setLineDash([3, 3]); ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(px, a.top); ctx.lineTo(px, a.bottom); ctx.stroke();
      }
      ctx.setLineDash([]);
      ctx.font = '600 9.5px JetBrains Mono';
      for (const m of marks) {
        const i = YEARS.indexOf(m.year);
        if (i < 0) continue;
        const px = x.getPixelForValue(i);
        ctx.fillStyle = m.color; ctx.strokeStyle = m.color; ctx.globalAlpha = 0.9;
        ctx.beginPath(); ctx.moveTo(px, a.bottom); ctx.lineTo(px, a.bottom - 8); ctx.stroke();
        ctx.fillText(`▲${m.label}`, px - 9, a.bottom - 11);
      }
      ctx.restore();
    },
  };
}

export function refreshSiteChart() {
  charts.forEach((c) => c.draw());
}

/* ------------------------------------------------------------------ data centre */
const statusCss = (d) => (d.status === 'operational' ? '#34d399' : d.status === 'under_construction' ? '#fda4af' : '#a78bfa');

export function renderDC(d) {
  const { D } = app;
  const here = [d.lon, d.lat];
  const sitesBy = D.sites.map((s) => ({ s, km: distM([s.lon, s.lat], here) / 1000 }));
  const within = (km) => sitesBy.filter((x) => x.km <= km);
  const r5 = within(5), r10 = within(10), r25 = within(25);
  const closest = [...r25].sort((a, b) => a.km - b.km).slice(0, 6);
  const lps = D.landingPointsOman.map((l) => ({ l, km: distM(l.coord, here) / 1000 })).sort((a, b) => a.km - b.km);
  const lp = lps[0];
  const reach = lps.filter((x) => x.km <= 60);
  const reachCables = [...new Set(reach.flatMap((x) => x.l.cables))];
  const links = D.linkDefs.filter((l) => l.a === d || l.b === d).map((l) => {
    const other = l.kind === 'dc' ? (l.a === d ? l.b : l.a) : null;
    return other ? { kind: 'dc', o: other, km: distM([other.lon, other.lat], here) / 1000 } : { kind: 'lp', o: l.lp, km: distM(l.lp.coord, here) / 1000 };
  });
  const otherDCs = D.dcs.filter((x) => x !== d).map((x) => ({ x, km: distM([x.lon, x.lat], here) / 1000 })).filter((x) => x.km <= 50).sort((a, b) => a.km - b.km);
  const places = D.places.map(([name, lon, lat, pop]) => ({ name, pop, km: distM([lon, lat], here) / 1000 })).sort((a, b) => a.km - b.km).slice(0, 3);
  const maxMW = Math.max(...D.dcs.map((x) => x.mw || 0));
  const opBars = OPERATORS.map((o, k) => ({ label: o.name, v: r25.filter((x) => x.s.opMask & (1 << k)).length, color: rgb(o.color) }));
  const opMax = Math.max(...opBars.map((b) => b.v), 1);

  openPanel(`
    <div class="d-kicker"><span>Data centre</span><span style="color:var(--dim)">·</span><span>${esc(d.governorate || '')}</span></div>
    <div class="d-title">${esc(d.name)}</div>
    <div class="d-sub">${esc(d.operator)}</div>
    <div class="badges">
      <span class="badge" style="--c:${statusCss(d)}">${esc(d.statusLabel)}</span>
      ${d.type ? `<span class="badge" style="--c:#38bdf8">${esc(d.type)}</span>` : ''}
      ${d.capShort ? `<span class="badge" style="--c:#fbbf24">${esc(d.capShort)}</span>` : ''}
      ${d.hub ? '<span class="badge" style="--c:#7dd3fc">Network hub</span>' : ''}
    </div>
    ${nav([['d-over', 'Overview'], ['d-inside', 'Inside'], ['d-conn', 'Connectivity'], ['d-near', 'Nearby'], d.sources?.length ? ['d-src', 'Sources', d.sources.length] : null])}
    <div class="d-sec" id="d-over">
      ${d.description ? `<p style="color:#c3cce6;margin:0 0 10px">${esc(d.description)}</p>` : ''}
      ${d.statusNote ? `<p class="note" style="color:#fcd34d;margin-top:0">Status note: ${esc(d.statusNote)}</p>` : ''}
      <div class="grid2">
        ${cellBox('Opened / announced', esc(d.year || 'not published'))}
        ${cellBox('Status', esc(d.statusLabel))}
      </div>
      <dl class="kv" style="margin-top:10px">
        <dt>Capacity</dt><dd>${esc(d.capacity || 'not published')}</dd>
        <dt>Tier / cert.</dt><dd>${esc(d.tier || 'not published')}</dd>
        <dt>Operator</dt><dd>${esc(d.operator)}</dd>
      </dl>
    </div>
    <div class="d-sec" id="d-inside">
      <h4>Inside <span class="tag simu">illustrative layout</span></h4>
      <div class="schem">${dcSVG(d)}</div>
      ${d.mw ? `<div class="sub-h">Size vs the largest facility on the map</div>${bars([{ label: esc(d.short), v: Math.round(d.mw * 10) / 10, color: statusCss(d) }], maxMW)}<p class="note" style="margin-top:4px">≈ ${d.mw >= 1 ? d.mw.toFixed(1) : d.mw.toFixed(2)} MW-equivalent, estimated from the published ${/MW/i.test(`${d.capShort} ${d.capacity}`) ? 'power rating' : /rack|cabinet/i.test(`${d.capShort} ${d.capacity}`) ? 'rack count (~7 kW/rack)' : 'floor area'}.</p>` : ''}
      ${d.features?.length ? `<div class="sub-h">What the sources say is here <span class="tag real">public sources</span></div><ul class="list feat">${d.features.map((f) => `<li>${esc(f)}</li>`).join('')}</ul>` : ''}
      ${(() => {
    const L = lookMesh(d.id);
    if (!L) return '<p class="note">The drawing and the 3D model show the systems every data centre has (halls, power, cooling, fibre entry). They are not this facility\'s real floor plan.</p>';
    return `<div class="sub-h">3D model <span class="tag ${L.kind === 'photo' ? 'real' : 'simu'}">${L.kind === 'photo' ? 'from photos' : L.kind === 'rendering' ? 'from renderings' : 'from descriptions'}</span></div>
      <p class="note" style="margin-top:0">${esc(L.ref)} The model is about ${fmt(L.size[0])} × ${fmt(L.size[1])} m and ${fmt(L.h)} m high. It stands at the generalised ~1 km position, not on the real plot, so real buildings under it are hidden. The drawing above is a generic layout, not this facility's floor plan.</p>`;
  })()}
    </div>
    <div class="d-sec" id="d-conn">
      <h4>Connectivity</h4>
      ${links.length ? `<div class="sub-h">Backbone links <span class="tag simu">illustrative</span></div><ul class="list">${links.map((x) => x.kind === 'dc'
    ? `<li class="click" data-dc="${x.o.i}">${esc(x.o.short)}<span>${x.km.toFixed(0)} km · data centre</span></li>`
    : `<li class="click" data-lp="${esc(x.o.id)}">${esc(x.o.short)} landing station<span>${x.km.toFixed(0)} km · ${plural(x.o.cables.length, 'cable')}</span></li>`).join('')}</ul>` : ''}
      <div class="sub-h">Subsea systems within 60 km <span class="tag real">TeleGeography</span></div>
      ${reachCables.length ? `<div class="chips-static">${reachCables.map((n) => { const c = D.cables.cables.find((x) => x.name === n); return `<button class="chip on" data-cable="${esc(c?.id || '')}" style="--c:${c?.cssColor || '#7dd3fc'}"><i></i>${esc(n)}</button>`; }).join('')}</div>`
    : `<p class="note" style="margin-top:0">None. The nearest landing station is ${lp ? `${esc(lp.l.short)}, ${lp.km.toFixed(0)} km away` : 'far away'}.</p>`}
      ${reach.length ? `<ul class="list" style="margin-top:8px">${reach.map((x) => `<li class="click" data-lp="${esc(x.l.id)}">${esc(x.l.short)} landing station<span>${x.km.toFixed(0)} km · ${plural(x.l.cables.length, 'cable')}</span></li>`).join('')}</ul>` : ''}
    </div>
    <div class="d-sec" id="d-near">
      <h4>Nearby <span class="tag real">OpenCelliD sites</span></h4>
      <div class="grid3">
        ${cellBox('≤ 5 km', `${fmt(r5.length)} <small>sites</small>`)}
        ${cellBox('≤ 10 km', `${fmt(r10.length)} <small>sites</small>`)}
        ${cellBox('≤ 25 km', `${fmt(r25.length)} <small>sites</small>`)}
      </div>
      <div class="sub-h">Sites within 25 km by operator</div>
      ${bars(opBars, opMax)}
      ${closest.length ? `<div class="sub-h">Closest towers</div><ul class="list">${closest.map((x) => `<li class="click" data-i="${x.s.i}"><span style="color:var(--text);font-family:var(--mono)">${x.s.id}</span><span>${x.km.toFixed(1)} km · ${esc(x.s.structName)}</span></li>`).join('')}</ul>` : ''}
      ${otherDCs.length ? `<div class="sub-h">Other data centres within 50 km</div><ul class="list">${otherDCs.map((x) => `<li class="click" data-dc="${x.x.i}">${esc(x.x.short)}<span>${x.km.toFixed(0)} km · ${esc(x.x.statusLabel)}</span></li>`).join('')}</ul>` : ''}
      <dl class="kv" style="margin-top:10px"><dt>Area</dt><dd>${esc(d.address || d.town)}, ${esc(d.governorate)}</dd>
      <dt>Coordinates</dt><dd style="font-family:var(--mono)">${Math.abs(d.lat).toFixed(2)}°N, ${Math.abs(d.lon).toFixed(2)}°E <span style="color:var(--dim);font-family:var(--font)">(±1 km${d.coordQuality === 'exact' ? '' : ', approximate'})</span></dd>
      ${d.coordNote ? `<dt>Note</dt><dd>${esc(d.coordNote)}</dd>` : ''}
      <dt>Nearest places</dt><dd>${places.map((p) => `${esc(p.name)} ${p.km.toFixed(1)} km`).join(' · ')}</dd></dl>
    </div>
    ${d.sources?.length ? `<div class="d-sec" id="d-src"><h4>Sources</h4><ul class="list">${d.sources.map((s) => `<li><a href="${safeUrl(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a></li>`).join('')}</ul></div>` : ''}
    <div class="actions"><button class="btn primary" id="aFly">${ICON_3D}See the 3D model</button>${orbitBtn()}<button class="btn" id="aAll">All data centres</button></div>
  `);
  $('#aFly').addEventListener('click', () => app.closeUp({ kind: 'dc', i: d.i }, true));
  $('#aAll').addEventListener('click', () => { app.setSolo('datacenters', { keep: true }); app.select({ kind: 'dclist' }); app.fitDCs(); });
  wireLists();
}

/** Click handlers shared by every list in a panel. */
function wireLists() {
  const body = $('#detailBody');
  $$('[data-i]', body).forEach((el) => el.addEventListener('click', () => app.select({ kind: 'site', i: +el.dataset.i }, true)));
  $$('[data-dc]', body).forEach((el) => el.addEventListener('click', () => app.select({ kind: 'dc', i: +el.dataset.dc }, true)));
  $$('[data-lp]', body).forEach((el) => el.addEventListener('click', () => el.dataset.lp && app.select({ kind: 'lp', id: el.dataset.lp }, true)));
  $$('[data-cable]', body).forEach((el) => el.addEventListener('click', () => el.dataset.cable && app.select({ kind: 'cable', id: el.dataset.cable }, true)));
  $$('[data-wil]', body).forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); app.selectWilayat(+el.dataset.wil, true); }));
  $$('[data-gov]', body).forEach((el) => el.addEventListener('click', (e) => { e.preventDefault(); app.selectGov(+el.dataset.gov, true); }));
  $$('[data-fly]', body).forEach((el) => el.addEventListener('click', () => { const [x, y] = el.dataset.fly.split(',').map(Number); app.flyTo([x, y], CLOSE_UP.place.zoom, { pitch: CLOSE_UP.place.pitch }); }));
}

export function renderDCList() {
  const { D } = app;
  const groups = [
    ['operational', 'Operational'], ['under_construction', 'Under construction'], ['planned', 'Planned'], ['announced', 'Announced'],
  ].map(([k, label]) => ({ k, label, items: D.dcs.filter((d) => d.status === k).sort((a, b) => b.priority - a.priority) })).filter((g) => g.items.length);
  openPanel(`
    <div class="d-kicker"><span>Showing only data centres</span></div>
    <div class="d-title">Data centres in Oman</div>
    <div class="d-sub">${plural(D.dcs.length, 'mapped facility', 'mapped facilities')} · ${plural(D.dcPipeline.length, 'project')} with no disclosed site</div>
    <div class="grid2" style="margin-top:12px">${groups.map((g) => cellBox(g.label, fmt(g.items.length))).join('')}</div>
    ${groups.map((g) => `<div class="d-sec"><h4><i class="sdot" style="--c:${statusCss(g.items[0])}"></i>${g.label}</h4><ul class="list">${g.items.map((d) => `<li class="click" data-dc="${d.i}"><span style="color:var(--text)">${esc(d.short)}</span><span>${esc(d.town)}${d.capShort ? ' · ' + esc(d.capShort) : ''}</span></li>`).join('')}</ul></div>`).join('')}
    ${D.dcPipeline.length ? `<div class="d-sec"><h4>No site disclosed</h4><ul class="list">${D.dcPipeline.map((p) => `<li>${esc(p.name)}<span>${esc(p.capacity)}</span></li>`).join('')}</ul></div>` : ''}
    <div class="actions"><button class="btn" id="aShowAll">Show all layers again</button></div>
    <p class="note">Click a facility to fly to its 3D model. Coordinates are generalised to about 1 km.</p>
  `);
  $('#aShowAll').addEventListener('click', () => { app.setSolo(null); app.select(null); });
  wireLists();
}

export function renderCableList() {
  const { D } = app;
  const cables = [...D.cables.cables].sort((a, b) => (a.planned - b.planned) || ((a.rfsYear || 9999) - (b.rfsYear || 9999)));
  const live = cables.filter((c) => !c.planned);
  openPanel(`
    <div class="d-kicker"><span>Showing only subsea cables</span></div>
    <div class="d-title">Subsea cables landing in Oman</div>
    <div class="d-sub">${plural(live.length, 'system')} in service · ${plural(cables.length - live.length, 'planned system')}</div>
    <div class="grid2" style="margin-top:12px">
      ${cellBox('Landing stations', fmt(D.landingPointsOman.length))}
      ${cellBox('Countries reached', fmt(new Set(cables.flatMap((c) => c.landingPoints.map((n) => n.split(', ').pop()))).size))}
    </div>
    <div class="d-sec"><h4>Cable systems</h4><ul class="list">${cables.map((c) => `<li class="click" data-cable="${esc(c.id)}"><span style="color:var(--text)"><i class="sdot" style="--c:${c.cssColor}"></i>${esc(c.name)}</span><span>${c.planned ? 'planned ' + esc(c.rfsYear ?? '') : 'RFS ' + esc(c.rfsYear ?? '?')} · ${c.landingPoints.filter((n) => n.endsWith(', Oman')).length} in Oman</span></li>`).join('')}</ul></div>
    <div class="d-sec"><h4>Landing stations</h4><ul class="list">${[...D.landingPointsOman].sort((a, b) => b.cables.length - a.cables.length).map((l) => `<li class="click" data-lp="${esc(l.id)}">${esc(l.short)}<span>${plural(l.cables.length, 'cable')}</span></li>`).join('')}</ul></div>
    <div class="actions"><button class="btn" id="aShowAll">Show all layers again</button></div>
  `);
  $('#aShowAll').addEventListener('click', () => { app.setSolo(null); app.select(null); });
  wireLists();
}

export function renderCable(c) {
  const { D } = app;
  const omanLps = c.landingPoints.filter((n) => n.endsWith(', Oman'));
  const countries = [...new Set(c.landingPoints.map((n) => n.split(', ').pop()))];
  const tgUrl = `https://www.submarinecablemap.com/submarine-cable/${encodeURIComponent(c.id)}`;
  const dcs = omanLps.flatMap((n) => {
    const lp = D.landingPoints.find((l) => l.name === n);
    return lp ? D.dcs.map((d) => ({ d, km: distM(lp.coord, [d.lon, d.lat]) / 1000, lp })).filter((x) => x.km <= 30) : [];
  }).sort((a, b) => a.km - b.km);
  openPanel(`
    <div class="d-kicker"><span>Subsea cable</span></div>
    <div class="d-title">${esc(c.name)}</div>
    <div class="d-sub">${c.planned ? 'Planned' : 'In service'} · RFS ${esc(c.rfs || c.rfsYear || '?')}${c.length ? ' · ' + esc(c.length) : ''}</div>
    <div class="badges"><span class="badge" style="--c:${c.cssColor}">${c.planned ? 'Planned' : 'In service'}</span>
      <span class="badge" style="--c:#38bdf8">${c.landingPoints.length} landing points</span>
      <span class="badge" style="--c:#fbbf24">${omanLps.length} in Oman</span>
      <span class="badge" style="--c:#a78bfa">${plural(countries.length, 'country', 'countries')}</span></div>
    <div class="d-sec"><h4>Lands in Oman at</h4><ul class="list">${omanLps.map((n) => {
      const lp = D.landingPoints.find((l) => l.name === n);
      return `<li class="click" data-lp="${esc(lp?.id || '')}">${esc(n.replace(', Oman', ''))}<span>${lp ? plural(lp.cables.length, 'cable') : ''}</span></li>`;
    }).join('')}</ul></div>
    ${dcs.length ? `<div class="d-sec"><h4>Data centres within 30 km of its Oman landings</h4><ul class="list">${dcs.map((x) => `<li class="click" data-dc="${x.d.i}">${esc(x.d.short)}<span>${x.km.toFixed(0)} km from ${esc(x.lp.short)}</span></li>`).join('')}</ul></div>` : ''}
    <div class="d-sec"><h4>Owners</h4><p style="color:#c3cce6;margin:0">${esc(c.owners || '–')}</p></div>
    <div class="d-sec"><h4>Countries reached</h4><p style="color:#c3cce6;margin:0;font-size:12px">${countries.map(esc).join(' · ')}</p></div>
    <div class="d-sec"><h4>All landing points</h4><p style="color:#c3cce6;margin:0;font-size:12px">${c.landingPoints.map(esc).join(' · ')}</p></div>
    <div class="actions"><a class="btn" href="${esc(tgUrl)}" target="_blank" rel="noopener">View on Submarine Cable Map ↗</a></div>
    <p class="note">Cable data © TeleGeography (CC BY-NC-SA 3.0).</p>
  `);
  wireLists();
}

export function renderLP(l) {
  const { D } = app;
  const dcs = D.dcs.map((d) => ({ d, km: distM(l.coord, [d.lon, d.lat]) / 1000 })).filter((x) => x.km < 60).sort((a, b) => a.km - b.km);
  const towers = D.sites.filter((s) => distM([s.lon, s.lat], l.coord) < 10000);
  const cables = l.cables.map((n) => D.cables.cables.find((x) => x.name === n)).filter(Boolean);
  const countries = [...new Set(cables.flatMap((c) => c.landingPoints.map((n) => n.split(', ').pop())))].filter((c) => c !== 'Oman');
  openPanel(`
    <div class="d-kicker"><span>Cable landing station</span></div>
    <div class="d-title">${esc(l.short)}</div>
    <div class="d-sub">${esc(l.name)} · ${latLon(l.coord[0], l.coord[1])}</div>
    <div class="badges"><span class="badge" style="--c:#38bdf8">${plural(l.cables.length, 'cable system')}</span><span class="badge" style="--c:#a78bfa">${plural(countries.length, 'country', 'countries')} reached</span></div>
    ${D.lsOperators[l.name] ? `<div class="d-sec"><h4>Operators</h4><p style="color:#c3cce6;margin:0">${esc(D.lsOperators[l.name])}</p></div>` : ''}
    <div class="d-sec"><h4>Cables landing here</h4><ul class="list">${l.cables.map((n) => {
      const c = D.cables.cables.find((x) => x.name === n);
      return `<li class="click" data-cable="${esc(c?.id || '')}"><span style="color:var(--text)"><i class="sdot" style="--c:${c?.cssColor || '#7dd3fc'}"></i>${esc(n)}</span><span>${c ? (c.planned ? 'planned ' + (c.rfsYear ?? '') : 'RFS ' + c.rfsYear) + (c.length ? ' · ' + esc(c.length) : '') : ''}</span></li>`;
    }).join('')}</ul></div>
    ${dcs.length ? `<div class="d-sec"><h4>Data centres within 60 km</h4><ul class="list">${dcs.map((x) => `<li class="click" data-dc="${x.d.i}">${esc(x.d.name)}<span>${x.km.toFixed(0)} km</span></li>`).join('')}</ul></div>` : ''}
    <div class="d-sec"><h4>Around it</h4><dl class="kv"><dt>Tower sites ≤ 10 km</dt><dd>${fmt(towers.length)}</dd><dt>Reaches</dt><dd>${countries.map(esc).join(' · ') || '–'}</dd></dl></div>
    <div class="actions"><button class="btn primary" id="aFly">${ICON_3D}See the 3D model</button>${orbitBtn()}</div>
    <p class="note">The building is an illustrative model at the town-level landing point. Landing point data © TeleGeography (CC BY-NC-SA 3.0).</p>
  `);
  $('#aFly').addEventListener('click', () => app.closeUp({ kind: 'lp', id: l.id }, true));
  wireLists();
}

/* ------------------------------------------------------------------ a building */
const cap1 = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const buildingTitle = (b) => cap1(b.name || (b.cls ? b.cls.replace(/_/g, ' ') : b.subtype ? `${b.subtype} building` : 'Building'));
const mFmt = (m) => (m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const compass = (deg) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 45) % 8];

export function renderBuilding(b) {
  const { D, state } = app;
  const yi = state.yi;
  const h = b.hInfo;
  const p = b.props || {};
  const src = BLD_SOURCES.find(([k]) => k === b.gsrc);
  const wil = b.wil >= 0 ? D.wilayats.features.find((f) => f.properties.wi === b.wil)?.properties : null;
  const S = b.serving || { near: [], best: [], n250: 0, n500: 0, n1k: 0 };
  const techs = (s) => [0, 1, 2, 3].filter((k) => s.techMask[yi] & (1 << k)).map((k) => techBadge(k)).join('');
  const floorsTxt = h.floors == null ? '–' : h.floorsKnown ? fmt(h.floors) : `≈ ${fmt(Math.round(h.floors))}`;
  const floorArea = b.areaM2 * Math.max(1, Math.round(h.floors || 1));
  const missing = OPERATORS.filter((op) => !S.best.some((x) => x.op === op));
  const groundM = state.layers.terrain && state.exag ? (b.z || 0) / state.exag : null;
  const details = [
    b.cls && ['Type', esc(b.cls.replace(/_/g, ' '))],
    b.subtype && ['Use', esc(b.subtype)],
    p.roof_shape && ['Roof', esc([p.roof_shape, p.roof_material].filter(Boolean).join(', '))],
    (p.facade_material || p.facade_color) && ['Facade', esc([p.facade_material, p.facade_color].filter(Boolean).join(', '))],
    b.part && ['Part of', 'a larger building (OpenStreetMap building part)'],
  ].filter(Boolean);

  openPanel(`
    <div class="d-kicker"><span>Building</span>${wil ? `<span style="color:var(--dim)">·</span><a href="#" class="lnk" data-wil="${b.wil}">${esc(wil.name)}</a>` : ''}</div>
    <div class="d-title">${esc(buildingTitle(b))}</div>
    <div class="d-sub">${src ? esc(src[1]) : 'Unknown source'} footprint · ${latLon(b.lon, b.lat)}</div>
    <div class="badges">
      <span class="badge" style="--c:${h.known ? '#2dd4bf' : h.floorsKnown ? '#7dd3fc' : '#94a3b8'}">${h.known ? '' : '≈ '}${h.h.toFixed(h.h < 10 ? 1 : 0)} m${h.known ? '' : h.floorsKnown ? ` · ${fmt(h.floors)} floors` : ' · estimated'}</span>
      ${src ? `<span class="badge" style="--c:${src[2]}">${esc(src[1])}</span>` : ''}
      ${S.best.map((x) => `<span class="badge" style="--c:${rgb(x.op.color)}">${x.op.short} ${mFmt(x.m)}</span>`).join('')}
    </div>
    ${nav([['b-over', 'Building'], ['b-cov', 'Coverage', S.best.length], ['b-near', 'Around'], ['b-data', 'Data']])}
    <div class="d-sec" id="b-over">
      <div class="grid2">
        ${cellBox('Height', `${h.known ? '' : '≈ '}${h.h.toFixed(h.h < 10 ? 1 : 0)} <small>m ${h.known ? '' : h.floorsKnown ? '(from floors)' : '(estimated)'}</small>`)}
        ${cellBox('Floors', `${floorsTxt}${h.floorsKnown ? '' : ' <small>(estimated)</small>'}`)}
        ${cellBox('Footprint', `${fmt(b.areaM2)} <small>m²</small>`)}
        ${cellBox('Floor area', `≈ ${fmt(floorArea)} <small>m²</small>`)}
      </div>
      ${details.length ? `<dl class="kv" style="margin-top:10px">${details.map(([k, v]) => `<dt>${k}</dt><dd>${v}</dd>`).join('')}</dl>` : ''}
      ${h.known ? '' : h.floorsKnown
    ? `<p class="note">The data gives ${fmt(h.floors)} floors but no height, so the 3D block is ${fmt(h.floors)} × 3.3 m plus a parapet.</p>`
    : '<p class="note">This footprint has no height or floor count in the open data, so the 3D block uses an estimate from its type (or 1–3 floors when the type is unknown).</p>'}
      <div class="actions" style="margin-top:10px"><button class="btn primary" id="aFly">${ICON_3D}See it in 3D</button>${orbitBtn()}</div>
    </div>
    <div class="d-sec" id="b-cov">
      <h4>Which towers serve it <span class="tag real">OpenCelliD sites</span></h4>
      ${S.best.length ? `<div class="serve">${S.best.map((x) => `<div class="serve-row" data-i="${x.s.i}" style="--c:${rgb(x.op.color)}" title="Open ${esc(x.s.id)}">
          <i></i>
          <div class="serve-main"><b>${x.op.name}</b><span><span class="mono">${esc(x.s.id)}</span> · ${mFmt(x.m)} to the ${compass(x.brg + 180)} · ${esc(x.s.structName)} ${x.s.height} m</span></div>
          <div class="serve-side"><div class="techs">${techs(x.s)}</div><em class="${x.beam >= 0 ? 'in' : ''}">${x.beam >= 0 ? `in sector ${x.beam + 1}'s beam` : 'between sectors'}</em></div>
        </div>`).join('')}</div>`
    : '<p class="note" style="margin-top:0">No tower site within 10 km in the OpenCelliD data.</p>'}
      ${missing.length && S.best.length ? `<p class="note">No ${missing.map((o) => o.name).join(' or ')} site within 10 km in the data${missing.some((o) => o.key === 'vodafone') ? ' (Vodafone Oman is new and thinly covered in OpenCelliD 2023)' : ''}.</p>` : ''}
      <div class="grid3" style="margin-top:10px">
        ${cellBox('Sites ≤ 250 m', fmt(S.n250))}
        ${cellBox('Sites ≤ 500 m', fmt(S.n500))}
        ${cellBox('Sites ≤ 1 km', fmt(S.n1k))}
      </div>
      ${S.near.length ? `<div class="sub-h">Closest tower sites</div><ul class="list">${S.near.map((x) => `<li class="click" data-i="${x.s.i}"><span style="color:var(--text)">${x.s.ops.map((o) => `<i class="sdot" style="--c:${rgb(o.op.color)}"></i>`).join('')}<span class="mono" style="color:var(--text);font-size:12px">${esc(x.s.id)}</span></span><span>${mFmt(x.m)} ${compass(x.brg + 180)} · ${x.s.emf[yi].toFixed(2)} V/m*</span></li>`).join('')}</ul>` : ''}
      <p class="note">The serving site is the closest one each operator has in the OpenCelliD data. Sector azimuths, structure and EMF (*) are simulated, so “in the beam” is illustrative.</p>
    </div>
    <div class="d-sec" id="b-near">
      <h4>Around it</h4>
      ${aroundBlock(b, 'Other buildings nearby')}
      <dl class="kv" style="margin-top:10px">
        ${wil ? `<dt>Wilayat</dt><dd><a href="#" class="lnk" data-wil="${b.wil}">${esc(wil.name)}</a>, ${esc(wil.gov)}</dd>` : ''}
        ${b.place ? `<dt>Nearest place</dt><dd>${esc(b.place.name)} · ${mFmt(b.place.m)}</dd>` : ''}
        ${b.nearestDC ? `<dt>Nearest data centre</dt><dd><a href="#" class="lnk" data-dc="${b.nearestDC.d.i}">${esc(b.nearestDC.d.short)}</a> · ${b.nearestDC.km.toFixed(b.nearestDC.km < 10 ? 1 : 0)} km</dd>` : ''}
        ${groundM != null ? `<dt>Ground</dt><dd>≈ ${fmt(Math.round(groundM))} m above sea level</dd>` : ''}
      </dl>
    </div>
    <div class="d-sec" id="b-data">
      <h4>Data</h4>
      <dl class="kv">
        <dt>Footprint</dt><dd>${src ? esc(src[1]) : esc(b.gsrc || 'unknown')}</dd>
        <dt>Height</dt><dd>${h.known ? `${esc(h.src || 'source data')}` : h.floorsKnown ? 'from the floor count' : 'estimated (no height in the data)'}</dd>
        ${p.id ? `<dt>Overture ID</dt><dd class="mono" style="font-size:11px;word-break:break-all">${esc(p.id)}</dd>` : ''}
        ${state.bld?.url ? `<dt>Release</dt><dd>Overture Maps ${esc(state.bld.release || '')}</dd>` : ''}
      </dl>
      ${b.osm ? `<div class="actions"><a class="btn" href="${safeUrl(b.osm)}" target="_blank" rel="noopener">Open in OpenStreetMap ↗</a></div>` : ''}
      <p class="note">Buildings © <a href="https://docs.overturemaps.org/attribution" target="_blank" rel="noopener">Overture Maps Foundation</a> (ODbL), combining OpenStreetMap contributors with Microsoft, Google and Esri footprint datasets. AI-traced footprints can miss or merge buildings.</p>
    </div>
  `);
  $('#aFly').addEventListener('click', () => app.closeUp(b, true));
  wireLists();
}

/* ------------------------------------------------------------------ areas: everything inside */
let areaSort = 'emf';
let areaLimit = 40;
let areaKey = '';
export function renderArea(A) {
  if (!A) return;
  const { D, state } = app;
  const yi = state.yi;
  const key = `${A.kind}:${A.wi ?? A.g ?? A.position}`;
  if (key !== areaKey) { areaKey = key; areaLimit = 40; }
  const ss = A.sites;
  const cells = ss.reduce((a, s) => a + s.cells, 0);
  const nr = ss.filter((s) => s.techMask[yi] & 8).length;
  const audits = ss.map((s) => s.emfRaw[yi]).filter(Boolean).map((r) => r[0] / 100);
  const meanE = audits.length ? audits.reduce((a, b) => a + b, 0) / audits.length : null;
  const byYear = YEARS.map((_, i) => { const v = ss.map((s) => s.emfRaw[i]).filter(Boolean).map((r) => r[0] / 100); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; });
  const ops = OPERATORS.map((o, k) => ({ label: o.name, v: ss.filter((s) => s.opMask & (1 << k)).length, color: rgb(o.color) }));
  const techs = [0, 1, 2].map((k) => ({ label: `${TECHS[k].key} ${TECHS[k].radio}`, v: ss.reduce((a, s) => a + s.ops.reduce((b, o) => b + o.c[k], 0), 0), color: rgb(TECHS[k].color) }));
  const structs = STRUCTS.map((st, i) => ({ label: `${STRUCT_ICONS[i]}${st.name}`, v: ss.filter((s) => s.struct === i).length, color: '#94a3b8' }));
  const backhaul = D.meta.backhaul.map((b, i) => ({ label: b, v: ss.filter((s) => s.backhaul === i).length, color: ['#38bdf8', '#e2e8f0', '#a78bfa'][i] }));
  const top = [...ss].sort((a, b) => b.emf[yi] - a.emf[yi]).slice(0, 6);
  const sorters = { emf: (a, b) => b.emf[yi] - a.emf[yi], cells: (a, b) => b.cells - a.cells, height: (a, b) => b.height - a.height, id: (a, b) => a.id.localeCompare(b.id) };
  const sorted = [...ss].sort(sorters[areaSort]);
  const places = [...A.places].sort((a, b) => (b[3] || 0) - (a[3] || 0) || a[0].localeCompare(b[0]));
  const nearestDC = !A.dcs.length && ss.length ? (() => {
    const c = [ss.reduce((a, s) => a + s.lon, 0) / ss.length, ss.reduce((a, s) => a + s.lat, 0) / ss.length];
    return D.dcs.map((d) => ({ d, km: distM(c, [d.lon, d.lat]) / 1000 })).sort((a, b) => a.km - b.km)[0];
  })() : null;
  const kicker = A.kind === 'wil' ? `<span>Wilayat</span><span style="color:var(--dim)">·</span><a href="#" class="lnk" data-gov="${A.govIdx}">${esc(A.sub)}</a>`
    : A.kind === 'gov' ? '<span>Governorate</span>' : '<span>Density hexagon</span>';
  const only = !!state.focus?.only;

  openPanel(`
    <div class="d-kicker">${kicker}</div>
    <div class="d-title">${esc(A.title)}</div>
    <div class="d-sub">${A.kind === 'hex' ? esc(A.sub) : `${fmt(Math.round(A.km2))} km²${A.kind === 'gov' ? ` · ${esc(A.sub)}` : ''}`} · everything inside this area</div>
    <div class="grid3" style="margin-top:12px">
      ${cellBox('Tower sites', fmt(ss.length))}
      ${cellBox('Cells', fmt(cells))}
      ${cellBox('Data centres', fmt(A.dcs.length))}
      ${cellBox('Landing stations', fmt(A.lps.length))}
      ${cellBox('Subsea cables', fmt(A.cables.length))}
      ${cellBox('Places', fmt(A.places.length))}
      ${cellBox(`5G sites ${state.year}*`, fmt(nr))}
      ${cellBox(`Mean EMF ${state.year}*`, meanE != null ? `${meanE.toFixed(2)} <small>V/m</small>` : '–')}
      ${A.km2 ? cellBox('Sites / 100 km²', (ss.length / A.km2 * 100).toFixed(ss.length / A.km2 * 100 < 10 ? 1 : 0)) : ''}
    </div>
    <div class="actions">
      <button class="btn ${only ? 'primary' : ''}" id="aOnly">${only ? 'Showing only this area' : 'Show only this area'}</button>
      <button class="btn" id="aFit">${ICON_3D}Fly there</button>
      ${orbitBtn()}
      <button class="btn" id="aAreaCsv">Sites CSV</button>
    </div>
    ${nav([['a-over', 'Overview'], ['a-towers', 'Towers', ss.length], ['a-dcs', 'Data centres', A.dcs.length], ['a-net', 'Network', A.lps.length + A.cables.length], A.wilayats ? ['a-wils', 'Wilayats', A.wilayats.length] : null, ['a-places', 'Places', A.places.length]])}
    <div class="d-sec" id="a-over">
      <h4>Operators</h4>${bars(ops, Math.max(...ops.map((o) => o.v), 1))}
      <h4 style="margin-top:14px">Cells by technology <span class="tag real">observed</span></h4>${bars(techs, Math.max(...techs.map((o) => o.v), 1))}
      <h4 style="margin-top:14px">Structure types <span class="tag simu">simulated</span></h4><div class="structs">${bars(structs, Math.max(...structs.map((o) => o.v), 1))}</div>
      <h4 style="margin-top:14px">Backhaul <span class="tag simu">simulated</span></h4>${bars(backhaul, Math.max(...backhaul.map((o) => o.v), 1))}
      <h4 style="margin-top:14px">Mean EMF by year <span class="tag simu">simulated</span></h4><div class="chart-box small"><canvas id="cArea"></canvas></div>
      ${top.length ? `<h4 style="margin-top:14px">Highest exposure · ${state.year}</h4><ul class="list">${top.map((s) => `<li class="click" data-i="${s.i}"><span style="color:var(--text);font-family:var(--mono)">${s.id}</span><span>${s.placeName ? esc(s.placeName) + ' · ' : ''}${s.emf[yi].toFixed(2)} V/m</span></li>`).join('')}</ul>` : ''}
    </div>
    <div class="d-sec" id="a-towers">
      <h4>All tower sites <span class="sort">sort <select id="aSort">${[['emf', 'EMF'], ['cells', 'cells'], ['height', 'height'], ['id', 'ID']].map(([k, l]) => `<option value="${k}" ${k === areaSort ? 'selected' : ''}>${l}</option>`).join('')}</select></span></h4>
      ${ss.length ? `<table class="mt sites"><thead><tr><th>Site</th><th>Ops</th><th>Tech</th><th>Type</th><th>V/m</th></tr></thead><tbody>${sorted.slice(0, areaLimit).map((s) => `<tr class="click" data-i="${s.i}"><td>${s.id}</td><td>${s.ops.map((o) => `<i class="sdot" style="--c:${rgb(o.op.color)}"></i>`).join('')}</td><td>${TECHS.filter((_, k) => s.techMask[yi] & (1 << k)).map((t) => t.key).join(' ')}</td><td><span class="ico-s">${STRUCT_ICONS[s.struct]}</span>${s.height} m</td><td style="color:${rgb(emfColor(s.emf[yi]))}">${s.emf[yi].toFixed(2)}</td></tr>`).join('')}</tbody></table>
      ${ss.length > areaLimit ? `<button class="btn more-btn" id="aMore">Show ${Math.min(60, ss.length - areaLimit)} more of ${fmt(ss.length - areaLimit)}</button>` : ''}` : '<p class="note">No tower sites in this area.</p>'}
    </div>
    <div class="d-sec" id="a-dcs">
      <h4>Data centres</h4>
      ${A.dcs.length ? `<ul class="list">${A.dcs.map((d) => `<li class="click" data-dc="${d.i}"><span style="color:var(--text)"><i class="sdot" style="--c:${statusCss(d)}"></i>${esc(d.short)}</span><span>${esc(d.statusLabel)}${d.capShort ? ' · ' + esc(d.capShort) : ''}</span></li>`).join('')}</ul>`
    : `<p class="note" style="margin-top:0">None inside this area.${nearestDC ? ` The nearest is <a href="#" data-dc="${nearestDC.d.i}">${esc(nearestDC.d.short)}</a>, ${nearestDC.km.toFixed(0)} km away.` : ''}</p>`}
    </div>
    <div class="d-sec" id="a-net">
      <h4>Landing stations &amp; subsea cables</h4>
      ${A.lps.length ? `<ul class="list">${A.lps.map((l) => `<li class="click" data-lp="${esc(l.id)}">${esc(l.short)} landing station<span>${plural(l.cables.length, 'cable')}</span></li>`).join('')}</ul>
      <div class="chips-static" style="margin-top:8px">${A.cables.map((c) => `<button class="chip on" data-cable="${esc(c.id)}" style="--c:${c.cssColor}"><i></i>${esc(c.name)}</button>`).join('')}</div>` : '<p class="note" style="margin-top:0">No cable landing stations in this area.</p>'}
    </div>
    ${A.wilayats ? `<div class="d-sec" id="a-wils"><h4>Wilayats</h4>${bars(A.wilayats.map((w) => ({ label: esc(w.name), v: w.sites, attr: `data-wil="${w.wi}"` })), A.wilayats[0]?.sites || 1)}</div>` : ''}
    <div class="d-sec" id="a-places">
      <h4>Places <span class="tag real">GeoNames</span></h4>
      ${places.length ? `<ul class="list cols">${places.slice(0, 60).map(([name, lon, lat, pop]) => `<li class="click" data-fly="${lon},${lat}">${esc(name)}<span>${pop ? 'pop. ' + fmt(pop) : ''}</span></li>`).join('')}</ul>${places.length > 60 ? `<p class="note">+${fmt(places.length - 60)} more places</p>` : ''}` : '<p class="note" style="margin-top:0">No named places in this area.</p>'}
    </div>
    <p class="note">* 5G upgrades and EMF values are simulated. Sites, operators and cells are real OpenCelliD observations.</p>
  `);
  wireLists();
  $('#aOnly').addEventListener('click', () => { app.setFocusOnly(!state.focus?.only); renderArea(app.areaContents(state.selected)); });
  $('#aFit').addEventListener('click', () => app.fitArea(A));
  $('#aAreaCsv').addEventListener('click', () => downloadText(`${A.title.replace(/[^a-z0-9]+/gi, '_')}_sites.csv`, areaCsv(A)));
  $('#aSort')?.addEventListener('change', (e) => { areaSort = e.target.value; rememberScroll(); renderArea(A); restoreScroll(); });
  $('#aMore')?.addEventListener('click', () => { areaLimit += 60; rememberScroll(); renderArea(A); restoreScroll(); });
  charts.push(new Chart($('#cArea'), {
    type: 'line',
    data: { labels: YEARS, datasets: [{ label: 'Mean V/m', data: byYear, borderColor: '#a78bfa', backgroundColor: 'rgba(167,139,250,.15)', fill: true, tension: 0.35, pointRadius: 2, borderWidth: 2 }] },
    options: chartOpts({ yTitle: 'V/m', legend: false }),
    plugins: [yearMarker(() => app.state.year)],
  }));
}

function areaCsv(A) {
  const { D, state } = app;
  const head = `site_id,lon,lat,wilayat,governorate,operators,cells,technologies_${state.year},structure_sim,height_m_sim,emf_v_m_${state.year}_sim`;
  const rows = A.sites.map((s) => [s.id, s.lon, s.lat, `"${s.wilName}"`, `"${s.govName}"`, s.ops.map((o) => o.op.name).join('|'), s.cells,
    TECHS.filter((_, k) => s.techMask[state.yi] & (1 << k)).map((t) => t.key).join('|'), s.structName, s.height, s.emf[state.yi].toFixed(2)].join(','));
  return [head, ...rows].join('\n') + `\n# ${A.title}: ${A.sites.length} sites; EMF, structure and height are SIMULATED. Source: OpenCelliD via UN Geoportal. ${D.meta?.generated || ''}`;
}

/* ------------------------------------------------------------------ insights */
export function renderInsights() {
  const { D, state } = app;
  const nat = D.national;
  const govRows = D.meta.govs.map((g, gi) => ({ ...g, gi, sites: D.sites.filter((s) => s.gov === gi).length })).sort((a, b) => b.sites - a.sites);
  const maxG = govRows[0].sites;
  const techTotals = [0, 1, 2].map((k) => D.sites.reduce((a, s) => a + s.ops.reduce((b, o) => b + o.c[k], 0), 0));
  const opTotals = OPERATORS.map((o, k) => D.sites.filter((s) => s.opMask & (1 << k)).length);
  const sharedN = D.sites.filter((s) => s.ops.length > 1).length;
  const structs = STRUCTS.map((st, i) => ({ label: `${STRUCT_ICONS[i]}${st.name}`, v: D.sites.filter((s) => s.struct === i).length, color: '#94a3b8' }));
  const n = nat[state.yi];
  openPanel(`
    <div class="d-kicker"><span>National insights</span></div>
    <div class="d-title">Oman at a glance</div>
    <div class="d-sub">${fmt(D.sites.length)} estimated tower sites, built from ${fmt(D.sites.reduce((a, s) => a + s.cells, 0))} observed cells</div>
    <div class="grid2" style="margin-top:12px">
      ${OPERATORS.map((o, k) => `<div class="cell" style="border-color:${rgb(o.color, 0.35)}"><span>${o.name}</span><b>${fmt(opTotals[k])} <small>sites</small></b></div>`).join('')}
      ${cellBox('Shared sites', `${fmt(sharedN)} <small>2+ operators</small>`)}
    </div>
    <p class="note">Vodafone Oman, the newest operator, has only ${fmt(D.sites.reduce((a, s) => a + s.counts[6] + s.counts[7] + s.counts[8], 0))} cells in this 2023 OpenCelliD snapshot, so its network is under-represented.</p>
    <div class="d-sec"><h4>Cells by technology <span class="tag real">observed</span></h4>
      ${bars([0, 1, 2].map((k) => ({ label: `${TECHS[k].key} ${TECHS[k].radio}`, v: techTotals[k], color: rgb(TECHS[k].color) })), Math.max(...techTotals))}
      <p class="note">The UN layer has no 5G NR cells. 5G in this map is a simulated upgrade path.</p>
    </div>
    <div class="d-sec"><h4>Tower structures <span class="tag simu">simulated</span></h4><div class="structs">${bars(structs, Math.max(...structs.map((x) => x.v)))}</div></div>
    <div class="d-sec"><h4>National EMF trend <span class="tag simu">simulated</span></h4>
      <div class="chart-box"><canvas id="cNat"></canvas></div>
      <div class="grid2" style="margin-top:8px">
        ${cellBox(`Mean ${state.year}`, `${n.mean.toFixed(2)} <small>V/m · ${pctOfLimit(n.mean).toFixed(1)}%</small>`)}
        ${cellBox(`Max ${state.year}`, `${n.max.toFixed(2)} <small>V/m · ${pctOfLimit(n.max).toFixed(1)}%</small>`)}
      </div>
    </div>
    <div class="d-sec"><h4>5G rollout <span class="tag simu">simulated</span></h4><div class="chart-box small"><canvas id="cNr"></canvas></div></div>
    <div class="d-sec"><h4>Sites by governorate <span style="text-transform:none;letter-spacing:0;color:var(--dim)">click to open</span></h4>
      ${bars(govRows.map((g) => ({ label: esc(g.name), v: g.sites, attr: `data-gov="${g.gi}"` })), maxG)}
    </div>
    <div class="d-sec"><h4>Data centres <span class="tag real">public sources</span></h4>
      <div class="grid2" style="margin-bottom:8px">
        ${cellBox('Operational', fmt(D.dcs.filter((d) => d.status === 'operational').length))}
        ${cellBox('Pipeline', `${fmt(D.dcs.filter((d) => d.status !== 'operational').length + D.dcPipeline.length)} <small>building / planned / announced</small>`)}
      </div>
      <ul class="list">${[...D.dcs].sort((a, b) => (a.status === 'operational' ? 0 : 1) - (b.status === 'operational' ? 0 : 1) || b.priority - a.priority)
        .map((d) => `<li class="click" data-dc="${d.i}">${esc(d.short)}<span>${esc(d.town)} · ${esc(d.statusLabel)}</span></li>`).join('')}
      ${D.dcPipeline.map((p) => `<li title="No site disclosed">${esc(p.name)}<span>no site disclosed · ${esc(p.capacity)}</span></li>`).join('')}</ul>
    </div>
  `);
  wireLists();
  charts.push(new Chart($('#cNat'), {
    type: 'line',
    data: { labels: YEARS, datasets: [
      { label: 'p95', data: nat.map((x) => x.p95), borderColor: '#fb923c', borderDash: [4, 3], pointRadius: 0, tension: 0.35, borderWidth: 1.5 },
      { label: 'Mean', data: nat.map((x) => x.mean), borderColor: '#38bdf8', backgroundColor: 'rgba(56,189,248,.14)', fill: true, pointRadius: 2, tension: 0.35, borderWidth: 2 },
      { label: 'Median', data: nat.map((x) => x.median), borderColor: '#34d399', pointRadius: 0, tension: 0.35, borderWidth: 1.5 },
    ] },
    options: chartOpts({ yTitle: 'V/m', tooltipLabel: (c) => `${c.dataset.label}: ${c.parsed.y.toFixed(2)} V/m` }),
    plugins: [yearMarker(() => app.state.year)],
  }));
  charts.push(new Chart($('#cNr'), {
    type: 'bar',
    data: { labels: YEARS, datasets: [{ label: '5G sites', data: nat.map((x) => x.nr), backgroundColor: YEARS.map((y) => (y === state.year ? 'rgba(232,121,249,.9)' : 'rgba(232,121,249,.4)')), borderRadius: 4 }] },
    options: chartOpts({ legend: false }),
  }));
}

/* ------------------------------------------------------------------ loader, hud, caption */
export function setLoader(text, p) {
  $('#loaderStep').textContent = text;
  if (p != null) $('#loaderBar').style.width = `${Math.round(clamp(p, 0, 1) * 100)}%`;
}
export function hideLoader() { $('#loader').classList.add('done'); }
export function showLoaderError(msg) {
  $('#loaderStep').innerHTML = `<span style="color:#fca5a5">${esc(msg)}</span><br/><span style="color:var(--dim)">Serve this folder over http (e.g. <code>python -m http.server</code>) and reload.</span>`;
}
export function hud(html) { const el = $('#hud'); if (html) { el.innerHTML = html; el.classList.add('on'); } else el.classList.remove('on'); }
export function caption(kicker, title, text) {
  const el = $('#caption');
  if (!title) { el.classList.remove('on'); return; }
  $('.cap-kicker', el).textContent = kicker;
  $('.cap-title', el).textContent = title;
  $('.cap-text', el).textContent = text;
  el.classList.add('on');
}
