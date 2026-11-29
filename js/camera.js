// Camera flights that work on 3D terrain.
//
// MapLibre 5.24's flyTo / easeTo lose the ground height on terrain: every frame's centre-elevation
// update is overwritten by the requested camera state, and the internal "freeze elevation" flag is
// never cleared afterwards. A long flight into the mountains then ends with the camera inside the
// hill, and MapLibre pushes it out by flattening the pitch, so the view lands somewhere else.
//
// These flights replay MapLibre's zoom-out / zoom-in curve (van Wijk & Nuij) frame by frame through
// jumpTo, which takes an explicit centre elevation. Near the end they lower the pitch if a hill
// behind the target would block the camera, and afterwards they switch ground tracking back on.
const { MercatorCoordinate, LngLat } = maplibregl;

let map = null;
let job = null;    // running flight: { raf, resolve }
let orbitJob = null;
let onOrbitChange = () => {};

export const cameraBusy = () => !!job || !!orbitJob;

export function initCamera(m, { orbitChanged } = {}) {
  map = m;
  if (orbitChanged) onOrbitChange = orbitChanged;
  unfreeze();
  // MapLibre's own animations (double-click zoom, compass, keyboard) leave the freeze on as well
  map.on('moveend', () => { if (!job && !orbitJob && !map.isEasing()) unfreeze(); });
  // any drag, scroll or touch takes the camera back from a flight or an orbit
  for (const ev of ['pointerdown', 'wheel', 'touchstart']) map.getCanvas().addEventListener(ev, () => { cancelFlight(); stopOrbit(); }, { passive: true });
}

function unfreeze() { if (map && map._elevationFreeze) map._elevationFreeze = false; }
function freeze() { if (map) map._elevationFreeze = true; }

/** Ground elevation as rendered (exaggerated), from whatever terrain tiles are loaded. */
function groundAt(lngLat) {
  const e = map.terrain ? map.queryTerrainElevation(lngLat) : 0;
  return Number.isFinite(e) ? e : null;
}

/** Is the camera at least `margin` metres above the ground under it? */
function clears(tr, margin) {
  const g = groundAt(tr.getCameraLngLat());
  return g == null || tr.getCameraAltitude() > g + margin;
}

/** Highest pitch ≤ `pitch` whose camera clears the terrain (keeps zoom, centre and bearing). */
function safePitch(center, zoom, pitch, bearing, elev, margin = 40) {
  if (!map.terrain) return pitch;
  const tr = map.transform.clone();
  tr.setCenter(LngLat.convert(center)); tr.setZoom(zoom); tr.setBearing(bearing); tr.setElevation(elev);
  for (let p = pitch; p > 28; p -= 3) {
    tr.setPitch(p);
    if (clears(tr, margin)) return p;
  }
  return 28;
}

/** Map centre that puts `target` `offset` pixels from the screen centre (3D-correct, with pitch). */
function centerFor(target, zoom, pitch, bearing, offset, elev) {
  if (!offset || (!offset[0] && !offset[1])) return target;
  const tr = map.transform.clone();
  tr.setZoom(zoom); tr.setPitch(pitch); tr.setBearing(bearing);
  tr.setCenter(LngLat.convert(target)); tr.setElevation(elev);
  const c = tr.centerPoint;
  tr.setLocationAtPoint(LngLat.convert(target), { x: c.x + offset[0], y: c.y + offset[1] });
  return [tr.center.lng, tr.center.lat];
}

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const nearestAngle = (from, to) => from + (((((to - from) % 360) + 540) % 360) - 180);

export function cancelFlight() {
  if (!job) return;
  cancelAnimationFrame(job.raf);
  const j = job;
  job = null;
  unfreeze();
  j.resolve(false);
}

/**
 * Fly the camera so `center` (the target) ends up `offset` px from the screen centre.
 * opts: center, zoom, pitch, bearing, offset [x, y], duration (ms), curve, easing,
 *       ground: target ground elevation in rendered metres (number or function), if known,
 *       clearTerrain: lower the pitch if a hill would block the camera (default true).
 * Resolves true on arrival, false if interrupted.
 */
export function fly(opts = {}) {
  cancelFlight();
  stopOrbit();
  return new Promise((resolve) => {
    const c0 = map.getCenter();
    const z0 = map.getZoom(), p0 = map.getPitch(), b0 = map.getBearing();
    const z1 = opts.zoom ?? z0;
    const b1 = nearestAngle(b0, opts.bearing ?? b0);
    let p1 = Math.min(opts.pitch ?? p0, map.getMaxPitch());
    const target = opts.center ? LngLat.convert(opts.center).toArray() : [c0.lng, c0.lat];
    const groundOf = () => {
      const g = typeof opts.ground === 'function' ? opts.ground() : opts.ground;
      return Number.isFinite(g) ? g : groundAt(target) ?? 0;
    };
    const e0 = groundAt(c0) ?? map.transform.elevation ?? 0;
    let e1 = groundOf();
    let end = centerFor(target, z1, p1, b1, opts.offset, e1);
    const m0 = MercatorCoordinate.fromLngLat(c0);
    let m1 = MercatorCoordinate.fromLngLat(end);

    // zoom-out / zoom-in path (same maths as MapLibre's flyTo), as (k) => [zoom, fraction travelled]
    const rho = opts.curve ?? 1.42, rho2 = rho * rho;
    const w0 = Math.max(map.getCanvas().clientWidth, map.getCanvas().clientHeight);
    const w1 = w0 / 2 ** (z1 - z0);
    const u1 = Math.hypot(m1.x - m0.x, m1.y - m0.y) * 512 * 2 ** z0;
    let path = null;
    if (u1 > 1e-6) {
      const zoomOut = (descent) => {
        const b = (w1 * w1 - w0 * w0 + (descent ? -1 : 1) * rho2 * rho2 * u1 * u1) / (2 * (descent ? w1 : w0) * rho2 * u1);
        return Math.log(Math.sqrt(b * b + 1) - b);
      };
      const r0 = zoomOut(false);
      const S = (zoomOut(true) - r0) / rho;
      if (Number.isFinite(S) && S > 0) {
        path = (k) => {
          const s = k * S;
          return [z0 + Math.log2(Math.cosh(r0 + rho * s) / Math.cosh(r0)), (w0 * ((Math.cosh(r0) * Math.tanh(r0 + rho * s) - Math.sinh(r0)) / rho2)) / u1];
        };
      }
    }
    path ||= (k) => [z0 + (z1 - z0) * k, k];

    const duration = Math.max(0, opts.duration ?? 2000);
    const easing = opts.easing || easeInOut;
    const clearTerrain = opts.clearTerrain !== false && map.terrain;
    const t0 = performance.now();
    let frameNo = 0;
    const frame = (now) => {
      const t = duration ? Math.min(1, (now - t0) / duration) : 1;
      const k = easing(t);
      // the destination's terrain sharpens as its tiles load during the descent
      if (k > 0.45 && (frameNo++ % 6 === 0 || t === 1)) {
        let moved = false;
        const g = groundOf();
        if (Math.abs(g - e1) > 1) { e1 = g; moved = true; }
        if (clearTerrain) {
          const safe = safePitch(end, z1, p1, b1, e1);
          if (safe < p1) { p1 = safe; moved = true; }
        }
        if (moved) {
          end = centerFor(target, z1, p1, b1, opts.offset, e1);
          m1 = MercatorCoordinate.fromLngLat(end);
        }
      }
      const [z, f] = t < 1 ? path(k) : [z1, 1];
      const center = new MercatorCoordinate(m0.x + (m1.x - m0.x) * f, m0.y + (m1.y - m0.y) * f).toLngLat();
      freeze(); // our elevation wins over MapLibre's re-clamping while flying
      map.jumpTo({ center, zoom: z, pitch: p0 + (p1 - p0) * k, bearing: b0 + (b1 - b0) * k, elevation: e0 + (e1 - e0) * k });
      if (t < 1) { job.raf = requestAnimationFrame(frame); return; }
      job = null;
      // once the destination's terrain has loaded: last check that no hill blocks the camera,
      // then hand ground tracking back to MapLibre
      let done = false;
      const release = () => {
        if (done || job || orbitJob) return;
        done = true;
        if (clearTerrain) settle();
        else unfreeze();
      };
      map.once('idle', release);
      setTimeout(release, 5000);
      resolve(true);
    };
    job = { raf: requestAnimationFrame(frame), resolve };
  });
}

/** After landing: put the centre on the real ground and lower the pitch if the camera would be in a hill. */
function settle() {
  const c = map.getCenter();
  const e = groundAt(c) ?? map.transform.elevation;
  const p0 = map.getPitch();
  const p1 = safePitch([c.lng, c.lat], map.getZoom(), p0, map.getBearing(), e, 30);
  const e0 = map.transform.elevation;
  if (p1 >= p0 - 0.5 && Math.abs(e - e0) < 2) { unfreeze(); return; }
  const t0 = performance.now(), dur = 700;
  const step = (now) => {
    const k = easeInOut(Math.min(1, (now - t0) / dur));
    freeze();
    map.jumpTo({ pitch: p0 + (p1 - p0) * k, elevation: e0 + (e - e0) * k });
    if (k < 1 && job?.settling) { job.raf = requestAnimationFrame(step); return; }
    job = null;
    unfreeze();
  };
  job = { raf: requestAnimationFrame(step), settling: true, resolve: () => {} };
}

/* ------------------------------------------------------------------ orbit */
/** Slowly circle the camera around `around` ([lon, lat]), keeping it at the same screen point. */
export function startOrbit(around, degPerSec = 7.5) {
  stopOrbit();
  cancelFlight();
  const ll = LngLat.convert(around);
  const pt = map.project(ll);
  let last = performance.now();
  const step = (now) => {
    const dt = Math.min(50, now - last);
    last = now;
    const tr = map.transform.clone();
    const b = tr.bearing + (dt / 1000) * degPerSec;
    tr.setBearing(b);
    tr.setLocationAtPoint(ll, pt);
    freeze();
    map.jumpTo({ center: tr.center, bearing: b, elevation: map.transform.elevation });
    orbitJob.raf = requestAnimationFrame(step);
  };
  orbitJob = { raf: requestAnimationFrame(step) };
  onOrbitChange(true);
}
export function stopOrbit() {
  if (!orbitJob) return;
  cancelAnimationFrame(orbitJob.raf);
  orbitJob = null;
  unfreeze();
  onOrbitChange(false);
}
export const isOrbiting = () => !!orbitJob;
