// Cinematic fly-through. Captions are computed from the loaded data so they stay accurate.
import { caption } from './ui.js';
import { fmt, distM } from './util.js';

let running = false;
let stopFn = null;

const pause = (ms) => new Promise((res) => { const t = setTimeout(res, ms); stopFn = () => { clearTimeout(t); res(); }; });

function stops(app) {
  const { D } = app;
  const lp = (name) => D.landingPoints.find((l) => l.name === name);
  const near = (c, km) => D.sites.filter((s) => distM([s.lon, s.lat], c) < km * 1000).length;
  const gov = (code) => D.govs.find((g) => g.code === code);
  const top = [...D.sites].sort((a, b) => b.ele - a.ele)[0];
  const dcIn = (town) => D.dcs.filter((d) => d.status === 'operational' && d.town?.toLowerCase().includes(town)).map((d) => d.short);
  const barka = lp('Barka, Oman'), salalah = lp('Salalah, Oman'), khasab = lp('Khasab, Oman');
  const list = [
    {
      cam: { center: [58.43, 23.585], zoom: 11.4, pitch: 64, bearing: -28 },
      kicker: 'Muscat Governorate', title: 'The capital grid',
      text: `${fmt(gov('MCT').sites)} estimated tower sites, the densest network in the country. ${fmt(near([58.43, 23.585], 12))} of them sit within 12 km of here.`,
    },
    {
      cam: { center: [57.875, 23.69], zoom: 12.2, pitch: 68, bearing: 38 },
      kicker: 'South Al Batinah', title: 'Barka cable hub',
      text: `${barka ? barka.cables.length : 8} subsea cable systems land at Barka, including 2Africa and EIG${dcIn('barka').length ? `. Home of ${dcIn('barka').join(', ')}` : ''}.`,
    },
    {
      cam: { center: [top.lon, top.lat], zoom: 11.3, pitch: 66, bearing: 160 },
      kicker: 'Al Hajar Mountains', title: 'Towers on the ridge',
      text: `The highest estimated site, ${top.id}${top.placeName ? ` near ${top.placeName}` : ''}, stands at about ${fmt(top.ele)} m. Terrain is exaggerated ${app.state.exag.toFixed(1)}×.`,
    },
    {
      cam: { center: [56.72, 24.35], zoom: 11.3, pitch: 60, bearing: -18 },
      kicker: 'North Al Batinah', title: 'Sohar',
      text: `Port and industrial city, with ${fmt(near([56.72, 24.35], 15))} sites within 15 km${dcIn('sohar').length ? ` and ${dcIn('sohar').join(', ')}` : ''}.`,
    },
    {
      cam: { center: [56.26, 26.17], zoom: 10.9, pitch: 72, bearing: -38 },
      kicker: 'Musandam', title: 'Fjords of Khasab',
      text: `${fmt(gov('MSN').sites)} sites cover the Strait of Hormuz peninsula. ${khasab ? khasab.cables.join(' and ') : 'FALCON and OMRAN/EPEG'} land at Khasab.`,
    },
    {
      cam: { center: [57.7, 19.66], zoom: 11.2, pitch: 62, bearing: 22 },
      kicker: 'Al Wusta', title: 'Duqm',
      text: `Special Economic Zone on the Arabian Sea${dcIn('duqm').length ? `, with ${dcIn('duqm').join(', ')}` : ''}. ${fmt(gov('WST').sites)} sites serve the whole governorate.`,
    },
    {
      cam: { center: [54.1, 17.03], zoom: 11.1, pitch: 66, bearing: -22 },
      kicker: 'Dhofar', title: 'Salalah gateway',
      text: `${salalah ? salalah.cables.length : 6} cable systems land here (${salalah ? salalah.cables.slice(0, 3).join(', ') : '2Africa'}…), on the main route linking the Gulf, Africa and Asia.`,
    },
  ];
  return list;
}

export async function runTour(app) {
  if (running) { stopTour(app); return; }
  const { map } = app;
  running = true;
  document.body.classList.add('touring');
  document.getElementById('btnTour').classList.add('on');
  app.select(null);
  const cancel = (e) => { if (e.originalEvent) stopTour(app); };
  map.on('dragstart', cancel); map.on('wheel', cancel);
  try {
    for (const s of stops(app)) {
      if (!running) break;
      caption(s.kicker, s.title, s.text);
      // app.fly keeps the camera above the terrain (MapLibre's flyTo can end inside a mountain)
      // a flight only stops early when the user grabs the map: that ends the tour where it is
      if (!(await app.fly({ ...s.cam, duration: 5600, curve: 1.45, offset: [0, -50] }))) { stopTour(app); break; }
      if (!running) break;
      if (!(await app.fly({ bearing: s.cam.bearing + 26, duration: 5200, easing: (x) => x, clearTerrain: false }))) { stopTour(app); break; }
      if (!running) break;
      await pause(250);
    }
  } finally {
    map.off('dragstart', cancel); map.off('wheel', cancel);
    const wasRunning = running;
    stopTour(app);
    if (wasRunning) app.home();
  }
}

export function stopTour() {
  if (!running) return;
  running = false;
  stopFn?.();
  caption(null);
  document.body.classList.remove('touring');
  document.getElementById('btnTour').classList.remove('on');
}

export const isTouring = () => running;
