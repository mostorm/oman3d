// Level of detail for the 3D tower models: towers near the camera get the detailed
// mesh plus their antennas, dishes, cabinets and guy wires; everything else gets a
// lightweight silhouette. Rebuilt only when the near set or the visible set changes.
import { MOUNTS, GUY } from './models.js';
import { distM } from './util.js';

export const NEAR_ZOOM = 10.6;
const MAX_NEAR = 900;
const NEAR_PX = 38; // a tower drawn at least this tall on screen gets the detailed model
const R = Math.PI / 180;

/**
 * Sites in view that are close enough to the camera to show detail, nearest first
 * (empty below NEAR_ZOOM). Uses the real camera position, so it works at steep pitch.
 * k = current model scale (see layers.scales).
 */
export function pickNear(visible, map, k) {
  if (map.getZoom() < NEAR_ZOOM) return [];
  const t = map.transform;
  const camLL = t.getCameraLngLat ? t.getCameraLngLat() : map.getCenter();
  const camAlt = t.getCameraAltitude ? t.getCameraAltitude() : 0;
  const fov = t.fov || 36.87;
  const focal = map.getCanvas().clientHeight / (2 * Math.tan((fov * Math.PI) / 360));
  const maxD = (k * 45 * focal) / NEAR_PX;
  const b = map.getBounds();
  const padX = (b.getEast() - b.getWest()) * 0.08, padY = (b.getNorth() - b.getSouth()) * 0.08;
  const w = b.getWest() - padX, e = b.getEast() + padX, so = b.getSouth() - padY, n = b.getNorth() + padY;
  const cand = [];
  for (const s of visible) {
    if (s.lon < w || s.lon > e || s.lat < so || s.lat > n) continue;
    const d = Math.hypot(distM([s.lon, s.lat], [camLL.lng, camLL.lat]), camAlt - (s.zt ?? s.z));
    if (d < maxD) cand.push([d, s]);
  }
  cand.sort((a, b2) => a[0] - b2[0]);
  return cand.slice(0, MAX_NEAR).map((x) => x[1]);
}

/** Rooftop blocks shrink when models are blown up, so they don't wall off the view. */
export const footprint = (si, k) => (si === 2 ? Math.min(1, Math.max(0.38, (2.4 * 2.2) / k)) : 1);

export function buildModelSets(visible, near) {
  const nearSet = new Set(near.map((s) => s.i));
  const five = () => [[], [], [], [], []];
  const far = five(), nearBy = five(), panels = five();
  const aau = [], dishes = [], cabinets = [], guys = [], beacons = [];
  for (const s of visible) {
    if (!nearSet.has(s.i)) far[s.struct].push(s);
    if ((s.struct === 0 && s.height >= 45) || s.struct === 4) beacons.push(s);
  }
  for (const s of near) {
    const si = s.struct, M = MOUNTS[si];
    nearBy[si].push(s);
    const pz = M.panelZ(s.height);
    for (let k = 0; k < s.sectors; k++) {
      const az = s.az0 + (k * 360) / s.sectors;
      const sn = Math.sin(az * R), cs = Math.cos(az * R);
      const op = s.ops[k % s.ops.length]?.op;
      panels[si].push({ s, k, op, yaw: -az, ox: sn * M.panelR, oy: cs * M.panelR, oz: pz });
      if (s.nrYear) aau.push({ s, nr: s.nrYear, yaw: -az, ox: sn * (M.panelR + 0.02), oy: cs * (M.panelR + 0.02), oz: pz - 1.85 });
    }
    if (s.backhaul === 1) {
      // microwave dish aimed at the nearest hub data centre
      const b = s.hubBearing ?? s.az0 + 45;
      dishes.push({ s, yaw: -b, roll: 0, sc: 1, ox: Math.sin(b * R) * M.dishR, oy: Math.cos(b * R) * M.dishR, oz: M.dishZ(s.height) });
    } else if (s.backhaul === 2) {
      // VSAT on the ground, looking up at a geostationary satellite to the south
      const a = s.az0 + 150, r = M.cabR + 2.6;
      dishes.push({ s, yaw: 180, roll: 52, sc: 1.6, ox: Math.sin(a * R) * r, oy: Math.cos(a * R) * r, oz: M.cabZ(s.height) + 1.1 });
    }
    const n = s.ops.length;
    s.ops.forEach((o, j) => {
      const a = s.az0 + 180 + (j - (n - 1) / 2) * (si === 0 ? 22 : 34);
      cabinets.push({ s, op: o.op, yaw: -a, ox: Math.sin(a * R) * M.cabR, oy: Math.cos(a * R) * M.cabR, oz: M.cabZ(s.height) + (si === 2 ? 0.25 : 0) });
    });
    if (si === 4) {
      for (let k = 0; k < 3; k++) {
        const a = s.az0 + k * 120;
        for (const f of GUY.levels) guys.push({ s, f, dx: Math.sin(a * R) * GUY.anchorR, dy: Math.cos(a * R) * GUY.anchorR });
      }
    }
  }
  return { far, near: nearBy, panels, aau, dishes, cabinets, guys, beacons, ripple: near, nearSet };
}
