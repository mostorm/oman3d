// Procedural low-poly 3D models for deck.gl SimpleMeshLayer.
// Units are metres; x = east, y = north, z = up, origin at the foot of the structure.
// Vertex colours are multiplied by each instance's colour, so white parts take the
// instance tint. No normals are supplied, so deck.gl shades every face flat (faceted look).

/* ------------------------------------------------------------------ palette (0..1) */
export const C = {
  steel: [0.78, 0.82, 0.88], steelD: [0.52, 0.56, 0.63], steelL: [0.88, 0.9, 0.94],
  concrete: [0.5, 0.52, 0.56], pad: [0.36, 0.38, 0.42],
  aviRed: [0.92, 0.27, 0.18], aviWhite: [0.95, 0.95, 0.96], beacon: [1, 0.25, 0.2],
  shelter: [0.82, 0.84, 0.86], roof: [0.42, 0.45, 0.5], fence: [0.55, 0.6, 0.66],
  slab: [0.36, 0.39, 0.46], winA: [0.95, 0.82, 0.52], winB: [0.42, 0.55, 0.78], winC: [0.3, 0.38, 0.55],
  barkA: [0.5, 0.36, 0.24], barkB: [0.42, 0.3, 0.2], frondA: [0.36, 0.62, 0.3], frondB: [0.26, 0.5, 0.24], dates: [0.85, 0.55, 0.18],
  wall: [0.84, 0.87, 0.92], rib: [0.66, 0.7, 0.78], roofDC: [0.32, 0.35, 0.42], glass: [0.3, 0.55, 0.85],
  chiller: [0.62, 0.66, 0.7], chillerTop: [0.5, 0.54, 0.6], fan: [0.15, 0.17, 0.22],
  genset: [0.9, 0.78, 0.32], gensetTop: [0.7, 0.6, 0.25], trafo: [0.58, 0.62, 0.6], white: [1, 1, 1],
  crane: [0.98, 0.78, 0.2], scaffold: [0.62, 0.64, 0.68], dome: [0.94, 0.95, 0.97],
};

/* ------------------------------------------------------------------ builder */
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

export class MB {
  constructor() { this.p = []; this.c = []; }
  tri(a, b, c, col) {
    this.p.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
    for (let i = 0; i < 3; i++) this.c.push(col[0], col[1], col[2]);
  }
  quad(a, b, c, d, col) { this.tri(a, b, c, col); this.tri(a, c, d, col); }
  /** Axis-aligned box centred on x,y from z0 up by h (half sizes hx, hy). */
  box(x, y, z0, hx, hy, h, col, top = col) {
    const z1 = z0 + h;
    const p = [[x - hx, y - hy], [x + hx, y - hy], [x + hx, y + hy], [x - hx, y + hy]];
    for (let i = 0; i < 4; i++) {
      const a = p[i], b = p[(i + 1) % 4];
      this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], col);
    }
    this.quad([p[0][0], p[0][1], z1], [p[1][0], p[1][1], z1], [p[2][0], p[2][1], z1], [p[3][0], p[3][1], z1], top);
  }
  /** Square beam between two points, half-width w (end caps skipped: they are never seen). */
  beam(A, B, w, col) {
    const d = sub(B, A);
    if (!Math.hypot(d[0], d[1], d[2])) return;
    const u = unit(d);
    const ref = Math.abs(u[2]) < 0.92 ? [0, 0, 1] : [1, 0, 0];
    const v = unit(cross(u, ref)), n = cross(u, v);
    const k = [add(mul(v, w), mul(n, w)), add(mul(v, -w), mul(n, w)), add(mul(v, -w), mul(n, -w)), add(mul(v, w), mul(n, -w))];
    for (let i = 0; i < 4; i++) {
      const c0 = k[i], c1 = k[(i + 1) % 4];
      this.quad(add(A, c0), add(A, c1), add(B, c1), add(B, c0), col);
    }
  }
  /** Vertical frustum with n sides. */
  cyl(x, y, z0, z1, r0, r1, n, col, capTop = true, rot = 0, topCol = col) {
    for (let i = 0; i < n; i++) {
      const a0 = rot + (i / n) * Math.PI * 2, a1 = rot + ((i + 1) / n) * Math.PI * 2;
      const p0 = [Math.sin(a0), Math.cos(a0)], p1 = [Math.sin(a1), Math.cos(a1)];
      this.quad([x + p0[0] * r0, y + p0[1] * r0, z0], [x + p1[0] * r0, y + p1[1] * r0, z0],
        [x + p1[0] * r1, y + p1[1] * r1, z1], [x + p0[0] * r1, y + p0[1] * r1, z1], col);
      if (capTop && r1 > 0) this.tri([x, y, z1], [x + p0[0] * r1, y + p0[1] * r1, z1], [x + p1[0] * r1, y + p1[1] * r1, z1], topCol);
    }
  }
  /** Frustum along any axis A→B (dishes, pipes). */
  cylAxis(A, B, r0, r1, n, col, capB = true, capCol = col) {
    const u = unit(sub(B, A));
    const ref = Math.abs(u[2]) < 0.92 ? [0, 0, 1] : [1, 0, 0];
    const v = unit(cross(u, ref)), w = cross(u, v);
    const ring = (P, r, a) => add(P, add(mul(v, Math.cos(a) * r), mul(w, Math.sin(a) * r)));
    for (let i = 0; i < n; i++) {
      const a0 = (i / n) * Math.PI * 2, a1 = ((i + 1) / n) * Math.PI * 2;
      this.quad(ring(A, r0, a0), ring(A, r0, a1), ring(B, r1, a1), ring(B, r1, a0), col);
      if (capB) this.tri(B, ring(B, r1, a0), ring(B, r1, a1), capCol);
    }
  }
  /** Rectangular fence made of posts and two rails. */
  fence(hx, hy, h = 2.2, step = 3.2, col = C.fence) {
    const corners = [[-hx, -hy], [hx, -hy], [hx, hy], [-hx, hy]];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(L / step));
      for (let k = 0; k < n; k++) {
        const t = k / n;
        const x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        this.beam([x, y, 0], [x, y, h], 0.05, col);
      }
      for (const z of [h * 0.45, h]) this.beam([a[0], a[1], z], [b[0], b[1], z], 0.035, col);
    }
  }
  build() {
    return {
      attributes: {
        POSITION: { value: new Float32Array(this.p), size: 3 },
        COLOR_0: { value: new Float32Array(this.c), size: 3 },
      },
      triangles: this.p.length / 9,
    };
  }
}

/* ------------------------------------------------------------------ structure specs */
// Order matches meta.structures in sites.json:
// 0 Lattice tower, 1 Monopole, 2 Rooftop, 3 Camouflaged palm, 4 Guyed mast
export const STRUCTS = [
  { key: 'lattice', name: 'Lattice tower', refH: 45 },
  { key: 'monopole', name: 'Monopole', refH: 28 },
  { key: 'rooftop', name: 'Rooftop', refH: 32 },
  { key: 'palm', name: 'Camouflaged palm', refH: 20 },
  { key: 'guyed', name: 'Guyed mast', refH: 66 },
];

/**
 * Where equipment sits on each structure (metres at real scale).
 * panelR: antenna radius from the axis; panelZ(h): antenna centre height for a site of height h.
 * dishR/dishZ: microwave dish; cabR/cabZ: cabinets; roof: building roof height (rooftop only).
 */
export const MOUNTS = [
  { panelR: 1.6, panelZ: (h) => h * 0.93, dishR: 1.25, dishZ: (h) => h * 0.72, cabR: 6.4, cabZ: () => 0, beacon: (h) => h + 3.4 },
  { panelR: 1.45, panelZ: (h) => h * 0.9, dishR: 0.85, dishZ: (h) => h * 0.7, cabR: 3.1, cabZ: () => 0, beacon: (h) => h + 2.6 },
  { panelR: 5.2, panelZ: (h) => h * 0.75 + 2.9, dishR: 2.0, dishZ: (h) => h * 0.75 + 4.2, cabR: 2.7, cabZ: (h) => h * 0.75, beacon: (h) => h + 1.6 },
  { panelR: 0.8, panelZ: (h) => h * 0.84, dishR: 0.75, dishZ: (h) => h * 0.68, cabR: 2.6, cabZ: () => 0, beacon: (h) => h + 1.2 },
  { panelR: 1.2, panelZ: (h) => h * 0.95, dishR: 1.0, dishZ: (h) => h * 0.62, cabR: 3.6, cabZ: () => 0, beacon: (h) => h + 3.2 },
];
export const roofHeight = (h) => h * 0.75;
/** Guy wires: anchor radius (m) and attachment heights (fractions of the mast height). */
export const GUY = { anchorR: 33, levels: [0.3, 0.62, 0.94] };

/* ------------------------------------------------------------------ towers: detailed */
function latticeNear() {
  const m = new MB(), H = 45, taper = 0.8 * H, b = 3.6, t = 0.85;
  const hw = (z) => (z >= taper ? t : b + (t - b) * (z / taper));
  const ring = (z) => { const w = hw(z); return [[-w, -w, z], [w, -w, z], [w, w, z], [-w, w, z]]; };
  const levels = [0, 7, 13.5, 19.5, 25, 30, 34, 36, 40.5, 45];
  for (let i = 0; i < levels.length - 1; i++) {
    const A = ring(levels[i]), B = ring(levels[i + 1]);
    for (let k = 0; k < 4; k++) {
      const k2 = (k + 1) % 4;
      m.beam(A[k], B[k], 0.16, C.steel);
      m.beam(A[k], B[k2], 0.06, C.steelL);
      m.beam(A[k2], B[k], 0.06, C.steelL);
      m.beam(B[k], B[k2], 0.07, C.steel);
    }
  }
  const g = ring(0.5);
  for (let k = 0; k < 4; k++) m.beam(g[k], g[(k + 1) % 4], 0.07, C.steel);
  for (const [x, y] of [[-b, -b], [b, -b], [b, b], [-b, b]]) m.box(x, y, -0.3, 0.6, 0.6, 0.75, C.concrete);
  m.box(0, 0, H * 0.88, t + 0.95, t + 0.95, 0.2, C.steelD);          // antenna platform
  m.box(0, 0, H * 0.66, t + 0.55, t + 0.55, 0.16, C.steelD);         // rest platform
  m.beam([0, 0, H], [0, 0, H + 3.1], 0.06, C.steel);                 // lightning rod
  m.box(0, 0, H + 3.1, 0.17, 0.17, 0.3, C.beacon);
  m.beam([t * 0.4, -t, 0.5], [t * 0.4, -t, H * 0.88], 0.05, C.steelD); // ladder
  m.box(0, -6.4, 0, 3.2, 1.3, 0.14, C.pad);                          // cabinet plinth
  m.box(-5.2, 5.0, 0, 2.0, 1.5, 2.8, C.shelter, C.roof);             // equipment shelter
  m.fence(8.6, 8.6);
  return m.build();
}

function monopoleNear() {
  const m = new MB(), H = 28;
  m.box(0, 0, -0.3, 1.2, 1.2, 0.6, C.concrete);
  m.cyl(0, 0, 0.3, H * 0.55, 0.58, 0.45, 12, C.steel, false);
  m.cyl(0, 0, H * 0.55, H * 0.565, 0.55, 0.55, 12, C.steelD);
  m.cyl(0, 0, H * 0.565, H, 0.42, 0.28, 12, C.steel);
  const pz = H * 0.9;
  m.cyl(0, 0, pz - 1.55, pz - 1.35, 1.6, 1.6, 12, C.steelD, true);    // platform ring
  for (let k = 0; k < 3; k++) {                                       // platform struts
    const a = (k / 3) * Math.PI * 2;
    m.beam([0, 0, pz - 2.6], [Math.sin(a) * 1.5, Math.cos(a) * 1.5, pz - 1.45], 0.05, C.steelD);
  }
  m.beam([0, 0, H], [0, 0, H + 2.3], 0.05, C.steel);
  m.box(0, 0, H + 2.3, 0.14, 0.14, 0.25, C.beacon);
  m.beam([0.48, 0, 0.5], [0.3, 0, pz - 1.6], 0.05, C.steelD);         // cable ladder
  m.box(0, -3.1, 0, 2.3, 1.1, 0.14, C.pad);
  m.fence(5.4, 5.4);
  return m.build();
}

function rooftopNear() {
  const m = new MB(), H = 32, hb = H * 0.75, hx = 7, hy = 5.5, floors = 7, fh = hb / floors;
  let seed = 5;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let f = 0; f < floors; f++) {
    const z0 = f * fh;
    m.box(0, 0, z0, hx, hy, fh * 0.24, C.slab);
    const zA = z0 + fh * 0.24, zB = z0 + fh;
    const ix = hx - 0.28, iy = hy - 0.28;
    const sides = [[[-ix, -iy], [ix, -iy]], [[ix, -iy], [ix, iy]], [[ix, iy], [-ix, iy]], [[-ix, iy], [-ix, -iy]]];
    for (const [a, b] of sides) {
      // each facade split into window bays, some lit
      const n = Math.abs(a[0] - b[0]) > 1 ? 5 : 4;
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        const p0 = [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0];
        const p1 = [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1];
        const r = rnd();
        const col = r < 0.32 ? C.winA : r < 0.7 ? C.winB : C.winC;
        m.quad([p0[0], p0[1], zA], [p1[0], p1[1], zA], [p1[0], p1[1], zB], [p0[0], p0[1], zB], col);
      }
    }
  }
  m.box(0, 0, hb - 0.1, hx + 0.1, hy + 0.1, 0.35, C.slab, C.roof);   // roof slab
  for (const [x, y, sx, sy] of [[0, hy, hx, 0.12], [0, -hy, hx, 0.12], [hx, 0, 0.12, hy], [-hx, 0, 0.12, hy]]) {
    m.box(x, y, hb + 0.25, sx, sy, 0.9, C.slab);                       // parapet
  }
  m.box(-3.6, 2.6, hb + 0.25, 1.8, 1.4, 2.6, C.shelter, C.roof);      // stair / lift room
  m.box(3.4, 2.7, hb + 0.25, 1.3, 0.9, 1.2, C.chiller, C.chillerTop); // AC unit
  m.beam([0.8, 0.6, hb + 0.25], [0.8, 0.6, H + 1.6], 0.12, C.steel);  // central pole
  m.box(0.8, 0.6, H + 1.6, 0.13, 0.13, 0.22, C.beacon);
  return m.build();
}

function palmNear() {
  const m = new MB(), H = 20;
  m.box(0, 0, -0.3, 1.0, 1.0, 0.55, C.concrete);
  const rings = 11;
  for (let i = 0; i < rings; i++) {
    const z0 = 0.25 + (i / rings) * (H - 0.25), z1 = 0.25 + ((i + 1) / rings) * (H - 0.25);
    const r0 = 0.54 - (i / rings) * 0.2, r1 = 0.54 - ((i + 1) / rings) * 0.2;
    m.cyl(0, 0, z0, z1, r0 * 1.06, r1, 8, i % 2 ? C.barkA : C.barkB, false, i * 0.2);
  }
  m.cyl(0, 0, H - 0.8, H + 0.6, 0.55, 0.16, 8, C.frondB, true);
  const n = 18;
  for (let k = 0; k < n; k++) {
    const upper = k % 2 === 1;
    const a = (k / n) * Math.PI * 2 + (upper ? 0.17 : 0);
    frond(m, a, H + (upper ? 0.35 : 0), upper ? 4.3 : 5.4, upper ? 1.5 : 0.7, upper ? -0.4 : -2.4, upper ? C.frondA : C.frondB);
  }
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4;
    m.box(Math.sin(a) * 0.6, Math.cos(a) * 0.6, H - 1.9, 0.22, 0.22, 0.9, C.dates);
  }
  m.box(0, -2.6, 0, 1.9, 1.0, 0.14, C.pad);
  return m.build();
}
function frond(m, a, z, L, lift, droop, col) {
  const d = [Math.sin(a), Math.cos(a)], q = [Math.cos(a), -Math.sin(a)];
  const pts = [[0.2, z], [L * 0.45, z + lift], [L, z + droop]];
  const wd = [0.12, 0.8, 0.04];
  for (let i = 0; i < 2; i++) {
    const [r0, z0] = pts[i], [r1, z1] = pts[i + 1];
    const c0 = [d[0] * r0, d[1] * r0, z0], c1 = [d[0] * r1, d[1] * r1, z1];
    const side = (c, w, s) => [c[0] + q[0] * w * s, c[1] + q[1] * w * s, c[2] + w * 0.4];
    m.quad(c0, c1, side(c1, wd[i + 1], 1), side(c0, wd[i], 1), col);
    m.quad(c0, side(c0, wd[i], -1), side(c1, wd[i + 1], -1), c1, col);
  }
}

function guyedNear() {
  const m = new MB(), H = 66, r = 0.75, n = 22;
  const legs = [0, 1, 2].map((k) => { const a = (k / 3) * Math.PI * 2; return [Math.sin(a) * r, Math.cos(a) * r]; });
  for (let i = 0; i < n; i++) {
    const z0 = 1 + (i / n) * (H - 1), z1 = 1 + ((i + 1) / n) * (H - 1);
    const band = Math.min(6, Math.floor((((z0 + z1) / 2) / H) * 7));
    const col = band % 2 ? C.aviWhite : C.aviRed;
    for (let k = 0; k < 3; k++) {
      const p = legs[k], q = legs[(k + 1) % 3];
      m.beam([p[0], p[1], z0], [p[0], p[1], z1], 0.075, col);
      m.beam([p[0], p[1], z0], [q[0], q[1], z1], 0.035, col);
      m.beam([p[0], p[1], z1], [q[0], q[1], z1], 0.04, col);
    }
  }
  m.cyl(0, 0, -0.3, 1, 1.1, 0.95, 6, C.concrete);
  m.beam([0, 0, H], [0, 0, H + 3], 0.05, C.steel);
  m.box(0, 0, H + 3, 0.16, 0.16, 0.3, C.beacon);
  for (let k = 0; k < 3; k++) {
    const a = (k / 3) * Math.PI * 2;
    m.box(Math.sin(a) * GUY.anchorR, Math.cos(a) * GUY.anchorR, -0.3, 1.3, 1.3, 0.9, C.concrete);
  }
  m.box(0, -3.6, 0, 2.6, 1.1, 0.14, C.pad);
  m.box(-4.6, 4.2, 0, 2.0, 1.5, 2.8, C.shelter, C.roof);
  m.fence(7, 7);
  return m.build();
}

/* ------------------------------------------------------------------ towers: far LOD silhouettes */
// Simplified, slightly fattened shapes so a tower still reads at 20–40 px tall.
function latticeFar() {
  const m = new MB(), H = 45, s2 = Math.SQRT2;
  m.cyl(0, 0, 0, H * 0.8, 3.6 * s2, 0.95 * s2, 4, C.white, false, Math.PI / 4);
  m.cyl(0, 0, H * 0.8, H, 0.95 * s2, 0.95 * s2, 4, C.white, true, Math.PI / 4);
  m.box(0, 0, H * 0.86, 2.1, 2.1, H * 0.1, C.steelL);
  m.beam([0, 0, H], [0, 0, H + 4], 0.35, C.white);
  return m.build();
}
function monopoleFar() {
  const m = new MB(), H = 28;
  m.cyl(0, 0, 0, H, 1.4, 0.85, 6, C.white, true);
  m.cyl(0, 0, H * 0.84, H * 0.96, 2.3, 2.3, 6, C.steelL, true);
  return m.build();
}
function rooftopFar() {
  const m = new MB(), H = 32, hb = H * 0.75;
  m.box(0, 0, 0, 7, 5.5, hb, C.winB, C.roof);
  m.box(0, 0, hb, 1.2, 1.2, H - hb + 1.5, C.white);
  m.box(0, 0, H - 3, 4, 4, 2.4, C.steelL);
  return m.build();
}
function palmFar() {
  const m = new MB(), H = 20;
  m.cyl(0, 0, 0, H - 1, 1.2, 0.8, 6, C.barkA, false);
  m.cyl(0, 0, H - 3.5, H + 1.6, 5.6, 0.8, 8, C.frondA, true);
  return m.build();
}
function guyedFar() {
  const m = new MB(), H = 66;
  for (let i = 0; i < 7; i++) m.cyl(0, 0, (i / 7) * H, ((i + 1) / 7) * H, 1.5, 1.5, 3, i % 2 ? C.aviWhite : C.aviRed, i === 6);
  m.beam([0, 0, H], [0, 0, H + 4], 0.4, C.white);
  return m.build();
}

/* ------------------------------------------------------------------ tower equipment */
function panelMesh(armLen) {
  const m = new MB();
  m.box(0, 0, -1.2, 0.24, 0.12, 2.4, C.white, C.white);          // radome, faces +y
  if (armLen > 0) for (const z of [-0.7, 0.7]) m.beam([0, -0.1, z], [0, -0.12 - armLen, z], 0.045, C.steelD);
  m.beam([0, -0.22, -1.25], [0, -0.22, 1.3], 0.04, C.steelD);    // mounting pipe
  return m.build();
}
function rooftopPanelMesh() {
  const m = new MB();
  m.box(0, 0, -1.2, 0.24, 0.12, 2.4, C.white, C.white);
  m.beam([0, -0.22, -2.9], [0, -0.22, 1.3], 0.06, C.steelD);     // pole down to the roof
  m.box(0, -0.22, -2.95, 0.4, 0.4, 0.12, C.concrete);            // ballast foot
  return m.build();
}
function aauMesh() {
  const m = new MB();
  m.box(0, 0.02, -0.45, 0.27, 0.1, 0.9, C.white, C.white);        // 5G massive-MIMO unit
  return m.build();
}
function dishMesh() {
  const m = new MB();
  m.cylAxis([0, -0.2, 0], [0, 0.18, 0], 0.62, 0.62, 12, C.aviWhite, true, C.steelL); // radome, faces +y
  m.cylAxis([0, -0.45, 0], [0, -0.2, 0], 0.22, 0.4, 8, C.steelL, false);
  m.beam([0, -0.45, 0], [0, -0.75, 0], 0.05, C.steelD);
  return m.build();
}
function cabinetMesh() {
  const m = new MB();
  m.box(0, 0, 0.14, 0.62, 0.42, 1.75, C.white, C.steelL);
  m.box(0, 0.43, 0.5, 0.45, 0.02, 1.0, C.steelL);                // door
  return m.build();
}

/* ------------------------------------------------------------------ data centres + landing stations */
function dcBody() {
  const m = new MB();
  m.box(0, 0, 0, 32, 20, 12, C.wall, C.roofDC);                  // data hall
  for (let x = -28; x <= 28; x += 8) for (const y of [20.1, -20.1]) m.box(x, y, 0, 0.5, 0.2, 12, C.rib);
  for (let f = 0; f < 4; f++) {                                  // NOC / office block
    m.box(39, 0, f * 4, 7, 12, 0.6, C.slab);
    m.box(39, 0, f * 4 + 0.6, 6.85, 11.85, 3.4, f % 2 ? C.glass : C.winB, C.slab);
  }
  m.box(39, 0, 16, 7.1, 12.1, 0.45, C.slab, C.roofDC);
  for (let i = 0; i < 6; i++) for (let j = 0; j < 2; j++) {      // rooftop chillers
    const x = -25 + i * 10, y = -8 + j * 16;
    m.box(x, y, 12, 3.8, 3.2, 1.9, C.chiller, C.chillerTop);
    m.cyl(x - 1.8, y, 13.9, 14.05, 1.35, 1.35, 10, C.fan);
    m.cyl(x + 1.8, y, 13.9, 14.05, 1.35, 1.35, 10, C.fan);
  }
  for (let i = 0; i < 7; i++) m.box(-26 + i * 8.6, -27.5, 0, 3.3, 2.2, 3.0, C.genset, C.gensetTop); // generators
  for (let i = 0; i < 3; i++) m.box(-42, -12 + i * 8, 0, 2.6, 2.3, 3.6, C.trafo);                    // transformers
  m.cylAxis([-26, 30, 1.6], [-8, 30, 1.6], 1.6, 1.6, 10, C.chiller, true);                          // fuel tank
  m.box(0, 0, -0.05, 54, 38, 0.1, C.pad);                       // compound slab
  m.fence(54, 38, 2.6, 4.5);
  return m.build();
}
function dcStrip() {
  const m = new MB();
  m.box(0, 0, 10.6, 32.25, 20.25, 0.8, C.white, C.white);
  return m.build();
}
function dcFrame() {
  const m = new MB();
  m.box(0, 0, -0.05, 54, 38, 0.1, C.pad);
  for (let x = -32; x <= 32; x += 8) for (let y = -20; y <= 20; y += 10) m.beam([x, y, 0], [x, y, 12], 0.35, C.scaffold);
  for (let x = -32; x <= 32; x += 8) m.beam([x, -20, 12], [x, 20, 12], 0.3, C.scaffold);
  for (let y = -20; y <= 20; y += 10) m.beam([-32, y, 12], [32, y, 12], 0.3, C.scaffold);
  m.box(0, 0, 0, 32, 20, 4.5, C.wall, C.roofDC);                 // walls rising
  m.box(-16, 0, 4.5, 16, 20, 3.5, C.wall, C.roofDC);
  // tower crane
  const cx = 12, cy = 28, Hc = 44;
  for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) m.beam([cx + dx, cy + dy, 0], [cx + dx, cy + dy, Hc], 0.12, C.crane);
  for (let z = 4; z < Hc; z += 4) m.box(cx, cy, z, 1.05, 1.05, 0.15, C.crane);
  m.box(cx, cy, Hc, 1.4, 1.4, 2.4, C.crane);
  m.beam([cx, cy - 38, Hc + 1.6], [cx, cy + 12, Hc + 1.6], 0.55, C.crane);   // jib + counter-jib
  m.box(cx, cy + 10, Hc + 0.4, 1.6, 2.2, 1.8, C.concrete);                   // counterweight
  m.beam([cx, cy, Hc + 2.4], [cx, cy, Hc + 8], 0.3, C.crane);
  m.beam([cx, cy, Hc + 8], [cx, cy - 36, Hc + 1.8], 0.06, C.steelD);         // jib tie
  m.beam([cx, cy - 22, Hc + 1.2], [cx, cy - 22, 14], 0.04, C.steelD);        // hook cable
  m.box(cx, cy - 22, 13, 0.6, 0.6, 1.0, C.genset);
  m.fence(54, 38, 2.4, 6);
  return m.build();
}
function dcGhost() {
  const m = new MB();
  m.box(0, 0, 0, 32, 20, 12, C.white, C.white);
  m.box(39, 0, 0, 7, 12, 16, C.white, C.white);
  return m.build();
}
function lsBody() {
  const m = new MB();
  m.box(0, 0, -0.05, 22, 15, 0.1, C.pad);
  m.box(0, 0, 0, 11, 7, 6.5, C.wall, C.roofDC);                 // cable landing station
  for (let x = -8; x <= 8; x += 4) for (const y of [7.1, -7.1]) m.box(x, y, 1.5, 1.2, 0.08, 2.4, C.winB);
  const steps = [[3.2, 0], [2.95, 1.1], [2.3, 2.1], [1.3, 2.8], [0, 3.1]];  // radome
  for (let i = 0; i < steps.length - 1; i++) m.cyl(5, 2, 6.5 + steps[i][1], 6.5 + steps[i + 1][1], steps[i][0], steps[i + 1][0], 12, C.dome, i === steps.length - 2);
  m.beam([-7, -3, 6.5], [-7, -3, 19], 0.14, C.steel);
  m.box(-7, -3, 19, 0.15, 0.15, 0.25, C.beacon);
  m.box(-16, 8, 0, 2.6, 1.6, 2.6, C.genset, C.gensetTop);
  m.box(-17, -6, 0, 1.6, 1.6, 0.6, C.concrete);                   // beach-manhole duct head
  m.fence(22, 15, 2.2, 4);
  return m.build();
}

/* ------------------------------------------------------------------ registry */
let cache = null;
export function meshes() {
  if (cache) return cache;
  cache = {
    near: [latticeNear(), monopoleNear(), rooftopNear(), palmNear(), guyedNear()],
    far: [latticeFar(), monopoleFar(), rooftopFar(), palmFar(), guyedFar()],
    panel: [panelMesh(0.62), panelMesh(0.12), rooftopPanelMesh(), panelMesh(0.35), panelMesh(0.35)],
    aau: aauMesh(), dish: dishMesh(), cabinet: cabinetMesh(),
    dc: dcBody(), dcStrip: dcStrip(), dcFrame: dcFrame(), dcGhost: dcGhost(), ls: lsBody(),
  };
  return cache;
}
