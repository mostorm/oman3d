// Facility-specific 3D models of Oman's data centres, modelled on public photos and renderings
// (each look lists what it is based on). They show what the building looks like; the position stays
// at the ~1 km generalised location used everywhere else on the map.
//
// Units are metres; x = east, y = north, z = up, origin at the middle of the site. Colours are
// real (the layer draws them untinted). `glow` parts (signs, lit windows) are drawn additively.
import { MB, C } from './models.js';

const hex = (h) => { const n = parseInt(h.replace('#', ''), 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; };
const tone = (c, k) => c.map((v) => Math.min(1, Math.max(0, v * k)));
const col = (c) => (typeof c === 'string' ? hex(c) : c);

const P = {
  asphalt: hex('#2c3038'), paving: hex('#8a8a86'), sand: hex('#b9a27a'), gravel: hex('#9b8f7d'),
  glass: hex('#3d5f7f'), glassDark: hex('#1f3346'), glassLit: hex('#ffd9a0'), frame: hex('#d9dde2'),
  rock: hex('#7d6a58'), rockD: hex('#5c4d40'), green: hex('#4f7d3a'), palm: hex('#3f6e2e'), trunk: hex('#7a5a3c'),
  solar: hex('#1b2a4a'), solarFrame: hex('#9aa3ad'), container: hex('#e7e9ec'), fan: hex('#1b1f26'),
};

/** Convex outline: a rectangle whose east end is a half-circle (racetrack / drum-ended block). */
export function racetrack(xWest, xDrum, r, n = 18) {
  const pts = [[xWest, -r]];
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI; pts.push([xDrum + r * Math.cos(a), r * Math.sin(a)]); }
  pts.push([xWest, r]);
  return pts; // counter-clockwise
}
/** Offset a convex counter-clockwise outline outward by d metres. */
export function grow(pts, d) {
  const n = pts.length;
  return pts.map((p, i) => {
    const a = pts[(i - 1 + n) % n], b = pts[(i + 1) % n];
    const e1 = [p[0] - a[0], p[1] - a[1]], e2 = [b[0] - p[0], b[1] - p[1]];
    const n1 = [e1[1], -e1[0]], n2 = [e2[1], -e2[0]];
    const l1 = Math.hypot(...n1) || 1, l2 = Math.hypot(...n2) || 1;
    const m = [n1[0] / l1 + n2[0] / l2, n1[1] / l1 + n2[1] / l2];
    const lm = Math.hypot(...m) || 1;
    const cos = (m[0] / lm) * (n1[0] / l1) + (m[1] / lm) * (n1[1] / l1);
    const k = d / Math.max(cos, 0.3);
    return [p[0] + (m[0] / lm) * k, p[1] + (m[1] / lm) * k];
  });
}

export class DB extends MB {
  /** Every primitive ends here: accept '#rrggbb' strings as well as [r, g, b] (0..1) colours. */
  tri(a, b, c, colour) { super.tri(a, b, c, col(colour)); }

  /** Extrude a convex outline from z0 to z1 (walls + flat top). */
  prism(pts, z0, z1, wall, top = wall) {
    const w = col(wall), t = col(top);
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], w);
    }
    for (let i = 1; i < pts.length - 1; i++) this.tri([pts[0][0], pts[0][1], z1], [pts[i][0], pts[i][1], z1], [pts[i + 1][0], pts[i + 1][1], z1], t);
    return this;
  }

  /** Wall-only band along an outline (no top), e.g. facade bands proud of the wall. */
  band(pts, z0, z1, c, closed = true) {
    const w = col(c);
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], w);
    }
    return this;
  }

  /** Vertical fins along a polyline (sun screens, "barcode" fins), heights from fn(t 0..1, i). */
  fins(pts, every, z0, hFn, c = '#f2f4f6', depth = 0.35) {
    const w = col(c);
    let i = 0;
    for (let s = 0; s < pts.length - 1; s++) {
      const a = pts[s], b = pts[s + 1];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const nx = (b[1] - a[1]) / (L || 1), ny = -(b[0] - a[0]) / (L || 1);
      for (let d = every / 2; d < L; d += every, i++) {
        const t = d / L, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        const [lo, hi] = hFn(i);
        this.beam([x + nx * depth, y + ny * depth, z0 + lo], [x + nx * depth, y + ny * depth, z0 + hi], 0.09, w);
      }
    }
    return this;
  }

  /** Ground slab (paving / asphalt / sand) centred at x, y. */
  pad(x, y, w, d, c = P.paving, z = -0.04) { this.box(x, y, z, w / 2, d / 2, 0.06, col(c)); return this; }

  /**
   * A building block with facade detail.
   * o.color wall · o.roof roof · o.ribs rib spacing (m) · o.ribColor · o.bands [{z,h,color}]
   * o.floors window rows ({n, glass, sill, head, sides}) · o.parapet height · o.glazing [{side,x0,x1,z0,z1,color}]
   */
  block(x, y, w, d, h, o = {}) {
    const wall = col(o.color || '#d9dde2');
    const roof = col(o.roof || tone(wall, 0.62));
    const hx = w / 2, hy = d / 2;
    this.box(x, y, o.z0 || 0, hx, hy, h, wall, roof);
    const z0 = o.z0 || 0, top = z0 + h;
    // vertical cladding ribs / panel joints, slightly proud of the wall
    if (o.ribs) {
      const rc = col(o.ribColor || tone(wall, 0.86));
      for (let t = -hx + o.ribs; t < hx - 0.5; t += o.ribs) for (const s of [1, -1]) this.box(x + t, y + s * (hy + 0.06), z0, 0.12, 0.06, h, rc);
      for (let t = -hy + o.ribs; t < hy - 0.5; t += o.ribs) for (const s of [1, -1]) this.box(x + s * (hx + 0.06), y + t, z0, 0.06, 0.12, h, rc);
    }
    // horizontal bands (brand stripes, plinths, cornices) on all four sides
    for (const b of o.bands || []) this.ring(x, y, hx + 0.08, hy + 0.08, z0 + b.z, b.h, col(b.color));
    // ribbon windows per floor
    if (o.floors) {
      const f = o.floors, fh = h / f.n;
      const g = col(f.glass || P.glass);
      for (let i = 0; i < f.n; i++) {
        const zb = z0 + i * fh + (f.sill ?? 0.9), hh = Math.min(fh - (f.sill ?? 0.9) - 0.3, f.head ?? fh * 0.5);
        if (hh > 0.3) this.windows(x, y, hx, hy, zb, hh, g, f.sides || 'all', f.inset ?? 1.2, f.mullion);
      }
    }
    for (const gl of o.glazing || []) this.panel(x, y, hx, hy, gl.side, gl.x0, gl.x1, z0 + gl.z0, z0 + gl.z1, col(gl.color || P.glass), gl.mullion);
    if (o.parapet) this.ring(x, y, hx, hy, top, o.parapet, tone(wall, 0.94), 0.35);
    return this;
  }

  /** Thin band wrapped around a w×d rectangle at height z (t = thickness of the band). */
  ring(x, y, hx, hy, z, h, c, t = 0.08) {
    this.box(x, y + hy, z, hx, t, h, c); this.box(x, y - hy, z, hx, t, h, c);
    this.box(x + hx, y, z, t, hy, h, c); this.box(x - hx, y, z, t, hy, h, c);
  }

  /** Ribbon windows on the chosen sides ('all', 'n', 's', 'e', 'w' or a string of them). */
  windows(x, y, hx, hy, z, h, g, sides = 'all', inset = 1.2, mullion = 0) {
    const has = (s) => sides === 'all' || sides.includes(s);
    if (has('n')) this.panel(x, y, hx, hy, 'n', -hx + inset, hx - inset, z, z + h, g, mullion);
    if (has('s')) this.panel(x, y, hx, hy, 's', -hx + inset, hx - inset, z, z + h, g, mullion);
    if (has('e')) this.panel(x, y, hx, hy, 'e', -hy + inset, hy - inset, z, z + h, g, mullion);
    if (has('w')) this.panel(x, y, hx, hy, 'w', -hy + inset, hy - inset, z, z + h, g, mullion);
  }

  /** A flat panel (glass, door, sign) on one face of a block, from a0 to a1 along the face. */
  panel(x, y, hx, hy, side, a0, a1, z0, z1, c, mullion = 0) {
    const o = 0.07;
    const m = (a0 + a1) / 2, half = Math.abs(a1 - a0) / 2;
    if (side === 'n') this.box(x + m, y + hy + o, z0, half, 0.04, z1 - z0, c);
    if (side === 's') this.box(x + m, y - hy - o, z0, half, 0.04, z1 - z0, c);
    if (side === 'e') this.box(x + hx + o, y + m, z0, 0.04, half, z1 - z0, c);
    if (side === 'w') this.box(x - hx - o, y + m, z0, 0.04, half, z1 - z0, c);
    if (mullion > 0) {
      const fc = P.frame;
      for (let t = a0 + mullion; t < a1 - 0.2; t += mullion) {
        if (side === 'n') this.box(x + t, y + hy + o + 0.03, z0, 0.06, 0.03, z1 - z0, fc);
        if (side === 's') this.box(x + t, y - hy - o - 0.03, z0, 0.06, 0.03, z1 - z0, fc);
        if (side === 'e') this.box(x + hx + o + 0.03, y + t, z0, 0.03, 0.06, z1 - z0, fc);
        if (side === 'w') this.box(x - hx - o - 0.03, y + t, z0, 0.03, 0.06, z1 - z0, fc);
      }
    }
    return this;
  }

  /** Gable-roofed shed / warehouse (ridge along x). */
  shed(x, y, w, d, h, o = {}) {
    const wall = col(o.color || '#d4d8dc'), roof = col(o.roof || '#8e969f');
    const rise = o.rise ?? d * 0.12;
    this.block(x, y, w, d, h, { color: wall, roof, ribs: o.ribs ?? 1.2, ribColor: tone(wall, 0.9) });
    const hx = w / 2, hy = d / 2, z = h;
    this.quad([x - hx, y - hy, z], [x + hx, y - hy, z], [x + hx, y, z + rise], [x - hx, y, z + rise], roof);
    this.quad([x - hx, y, z + rise], [x + hx, y, z + rise], [x + hx, y + hy, z], [x - hx, y + hy, z], tone(roof, 0.88));
    this.tri([x - hx, y - hy, z], [x - hx, y, z + rise], [x - hx, y + hy, z], wall);
    this.tri([x + hx, y + hy, z], [x + hx, y, z + rise], [x + hx, y - hy, z], wall);
    return this;
  }

  /** Air-cooled chillers in a grid (each 2.3 × 6 m with two fans), on the ground or a roof. */
  chillers(x, y, cols, rows, z = 0, o = {}) {
    const sx = o.dx ?? 3.4, sy = o.dy ?? 7.5;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const cx = x + (i - (cols - 1) / 2) * sx, cy = y + (j - (rows - 1) / 2) * sy;
      this.box(cx, cy, z, 1.15, 3, 2.2, C.chiller, C.chillerTop);
      for (const fy of [-1.5, 1.5]) this.cyl(cx, cy + fy, z + 2.2, z + 2.35, 0.95, 0.95, 10, P.fan);
    }
    return this;
  }

  /** Containerised diesel generators in a row along x, with exhaust stacks. */
  gensets(x, y, n, o = {}) {
    const c = col(o.color || '#e8e2cf'), sp = o.spacing ?? 4.2;
    for (let i = 0; i < n; i++) {
      const gx = x + (i - (n - 1) / 2) * sp;
      this.box(gx, y, 0, 1.3, o.len ?? 5.5, 2.9, c, tone(c, 0.8));
      this.cyl(gx, y + (o.len ?? 5.5) - 1, 2.9, 5.2, 0.22, 0.22, 8, C.steelD);
    }
    return this;
  }

  /** Horizontal fuel tanks. */
  tanks(x, y, n, o = {}) {
    for (let i = 0; i < n; i++) {
      const ty = y + (i - (n - 1) / 2) * 4;
      this.cylAxis([x - (o.len ?? 7), ty, 1.6], [x + (o.len ?? 7), ty, 1.6], 1.5, 1.5, 12, col(o.color || '#dfe3e6'), true);
    }
    return this;
  }

  transformers(x, y, n) {
    for (let i = 0; i < n; i++) { const tx = x + i * 5.5; this.box(tx, y, 0, 1.8, 1.5, 2.8, C.trafo); this.box(tx, y, 2.8, 0.9, 0.6, 1.0, tone(C.trafo, 0.8)); }
    return this;
  }

  /** Tilted solar panel rows (w × d area, rows along x). */
  solar(x, y, w, d, z = 0, o = {}) {
    const rowD = o.rowD ?? 2.2, gap = o.gap ?? 1.6, tilt = o.tilt ?? 0.9;
    for (let yy = -d / 2 + rowD / 2; yy <= d / 2 - rowD / 2 + 0.01; yy += rowD + gap) {
      const y0 = y + yy - rowD / 2, y1 = y + yy + rowD / 2;
      this.quad([x - w / 2, y0, z + 0.5], [x + w / 2, y0, z + 0.5], [x + w / 2, y1, z + 0.5 + tilt], [x - w / 2, y1, z + 0.5 + tilt], P.solar);
      this.box(x, y1, z, w / 2, 0.06, 0.5 + tilt, P.solarFrame);
    }
    return this;
  }

  /** 40-ft containers (12.2 × 2.4 m) in a grid, long side along x, with fan grilles on top. */
  containers(x, y, cols, rows, o = {}) {
    const c = col(o.color || P.container), sx = o.dx ?? 13.5, sy = o.dy ?? 4.2;
    for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
      const cx = x + (i - (cols - 1) / 2) * sx, cy = y + (j - (rows - 1) / 2) * sy;
      this.box(cx, cy, 0.3, 6.1, 1.22, 2.6, c, tone(c, 0.86));
      if (o.fans !== false) for (let k = -2; k <= 2; k++) this.cyl(cx + k * 2.4, cy, 2.9, 3.05, 0.62, 0.62, 8, P.fan);
    }
    return this;
  }

  /** Lattice telecom mast. */
  mast(x, y, h, z = 0) {
    const r = 0.9;
    const legs = [[-r, -r], [r, -r], [r, r], [-r, r]];
    for (const [dx, dy] of legs) this.beam([x + dx, y + dy, z], [x + dx * 0.35, y + dy * 0.35, z + h], 0.07, C.steel);
    for (let zz = z + 3; zz < z + h; zz += 3) { const k = 1 - 0.65 * ((zz - z) / h); this.box(x, y, zz, r * k, r * k, 0.08, C.steelD); }
    this.box(x, y, z + h, 0.12, 0.12, 0.3, C.beacon);
    return this;
  }

  /** Radome / glass dome (stepped hemisphere). */
  dome(x, y, z, r, c = C.dome) {
    const st = [[1, 0], [0.92, 0.35], [0.72, 0.68], [0.42, 0.9], [0, 1]];
    for (let i = 0; i < st.length - 1; i++) this.cyl(x, y, z + st[i][1] * r, z + st[i + 1][1] * r, st[i][0] * r, st[i + 1][0] * r, 14, col(c), i === st.length - 2);
    return this;
  }

  /** Curved block between radii r0 and r1 from angle a0 to a1 (radians), in n slices with per-slice height and colour. */
  arc(cx, cy, r0, r1, a0, a1, n, hFn, cFn, roof = '#e8e9ea') {
    const p = (r, a) => [cx + r * Math.cos(a), cy + r * Math.sin(a)];
    for (let i = 0; i < n; i++) {
      const t0 = a0 + ((a1 - a0) * i) / n, t1 = a0 + ((a1 - a0) * (i + 1)) / n;
      this.prism([p(r0, t0), p(r1, t0), p(r1, t1), p(r0, t1)], 0, hFn(i, (i + 0.5) / n), cFn(i), roof);
    }
    return this;
  }

  /** Crenellations (Omani notched parapet) along a rectangle's top edge. */
  notches(x, y, w, d, z, c, every = 2.4, size = 0.9) {
    const cc = col(c);
    for (let t = -w / 2 + every / 2; t < w / 2; t += every) for (const s of [1, -1]) this.box(x + t, y + s * (d / 2), z, size / 2, 0.25, size, cc);
    for (let t = -d / 2 + every / 2; t < d / 2; t += every) for (const s of [1, -1]) this.box(x + s * (w / 2), y + t, z, 0.25, size / 2, size, cc);
    return this;
  }


  /** Flat roof canopy on thin columns. */
  canopy(x, y, w, d, z, c = '#e7e9ec') {
    this.box(x, y, z, w / 2, d / 2, 0.35, col(c));
    for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.beam([x + sx * (w / 2 - 0.4), y + sy * (d / 2 - 0.4), 0], [x + sx * (w / 2 - 0.4), y + sy * (d / 2 - 0.4), z], 0.15, C.steelL);
    return this;
  }

  /** Parking with white bay lines. */
  parking(x, y, w, d) {
    this.pad(x, y, w, d, P.asphalt, -0.02);
    for (let t = -w / 2 + 2.6; t < w / 2; t += 2.6) this.box(x + t, y, 0.03, 0.06, d / 2 - 0.6, 0.01, C.white);
    return this;
  }

  /** A row of palm trees. */
  palms(x, y, n, spacing = 6, dir = 'x') {
    for (let i = 0; i < n; i++) {
      const px = x + (dir === 'x' ? (i - (n - 1) / 2) * spacing : 0), py = y + (dir === 'y' ? (i - (n - 1) / 2) * spacing : 0);
      this.cyl(px, py, 0, 6, 0.25, 0.2, 6, P.trunk);
      for (let k = 0; k < 6; k++) { const a = (k / 6) * Math.PI * 2; this.beam([px, py, 6], [px + Math.sin(a) * 2.6, py + Math.cos(a) * 2.6, 5], 0.35, P.palm); }
    }
    return this;
  }

  /** Craggy rock mass (for the mountain-side facility). */
  rock(x, y, w, d, h, c = P.rock) {
    const steps = 4;
    for (let i = 0; i < steps; i++) {
      const k = 1 - i / steps;
      this.box(x + (i % 2 ? 1.5 : -1.2) * i, y + i * 1.1, (h / steps) * i, (w / 2) * k, (d / 2) * k, h / steps + 0.4, i % 2 ? col(c) : tone(col(c), 0.86), tone(col(c), 0.8));
    }
    return this;
  }

  /** Tower crane (for sites still under construction). */
  crane(x, y, h = 42, jib = 40, rot = 0) {
    const yel = col('#f5c518');
    for (const [dx, dy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) this.beam([x + dx, y + dy, 0], [x + dx, y + dy, h], 0.12, yel);
    for (let z = 4; z < h; z += 4) this.box(x, y, z, 1.05, 1.05, 0.15, yel);
    this.box(x, y, h, 1.4, 1.4, 2.4, yel);
    const c = Math.cos(rot), s = Math.sin(rot);
    const at = (t) => [x + c * t, y + s * t];
    const [jx, jy] = at(-jib), [cx2, cy2] = at(jib * 0.3);
    this.beam([jx, jy, h + 1.6], [cx2, cy2, h + 1.6], 0.55, yel);
    this.box(cx2, cy2, h + 0.4, 1.6, 1.6, 1.8, C.concrete);
    this.beam([x, y, h + 2.4], [x, y, h + 8], 0.3, yel);
    this.beam([x, y, h + 8], [jx, jy, h + 1.8], 0.06, C.steelD);
    const [hx2, hy2] = at(-jib * 0.55);
    this.beam([hx2, hy2, h + 1.2], [hx2, hy2, h * 0.35], 0.04, C.steelD);
    return this;
  }

  /** Site fence around a w × d rectangle centred at x, y. */
  perimeter(x, y, w, d, h = 2.4) {
    const corners = [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]];
    for (let i = 0; i < 4; i++) {
      const a = corners[i], b = corners[(i + 1) % 4];
      const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
      const n = Math.max(1, Math.round(L / 4));
      for (let k = 0; k < n; k++) { const t = k / n; const px = a[0] + (b[0] - a[0]) * t, py = a[1] + (b[1] - a[1]) * t; this.beam([px, py, 0], [px, py, h], 0.05, C.fence); }
      for (const z of [h * 0.5, h]) this.beam([a[0], a[1], z], [b[0], b[1], z], 0.035, C.fence);
    }
    return this;
  }
}

/* ------------------------------------------------------------------ looks
 * Each look: kind ('photo' | 'rendering' | 'description'), ref (what it is based on), size [w, d, h]
 * of the whole site (h = roof height, for labels and beams; w × d also clears the real buildings
 * underneath), build(m, g) with m = solid parts and g = glowing parts (signs).
 * Facilities without a look keep the generic model. */
const OOREDOO_RED = hex('#ed1c24');
/** Move an outline by dx, dy. */
const shift = (pts, dx, dy) => pts.map(([x, y]) => [x + dx, y + dy]);

/** Telco / small enterprise data centre: a plain block with rooftop condensers, yard, optional mast. */
function telcoBlock(m, o) {
  const { w, d, h, color, floors = 1 } = o;
  m.pad(0, 0, w + 30, d + 24, o.ground || P.gravel);
  m.block(-4, 0, w, d, h, { color, parapet: 1.0, floors: { n: floors, glass: P.glassDark, sides: o.windows || 'ns', sill: 1.3, head: 1.3, inset: 2 }, bands: floors > 1 ? [{ z: h / floors - 0.2, h: 0.35, color: tone(col(color), 0.9) }] : [] });
  m.chillers(-4, 0, Math.max(2, Math.round(w / 8)), d > 18 ? 2 : 1, h, { dy: 7 });
  if (o.mast) m.mast(w / 2 + 6, d / 2 - 2, o.mast);
  m.gensets(w / 2 + 8, -d / 2 + 6, o.gensets ?? 2, { len: 5 });
  if (o.tank !== false) m.tanks(w / 2 + 9, d / 2 + 6, 1, { len: 4.5 });
  if (o.notches) m.notches(-4, 0, w, d, h + 1.0, color);
  m.ring(0, 0, (w + 26) / 2, (d + 20) / 2, 0, 2.6, o.wall ? col(o.wall) : C.fence, 0.18);
}

export const LOOKS = {
  /* ---------------- Muscat / South Al Batinah (photo research, Nov 2026) */
  'eqx-mc1': {
    kind: 'photo', size: [100, 76, 13],
    ref: 'Modelled on photos of the Barka site (the generator frame and fuel-tank yard are documented by the fuel contractor): a two-storey grey precast data block with a black stair tower, a finned office block with one rounded end, four container generators stacked in a steel frame, and bunded diesel tanks.',
    build(m) {
      const PANEL = '#9ea0a2', FIN = '#2f3133';
      m.pad(0, 0, 100, 76, P.sand);
      m.pad(-4, 2, 88, 62, P.paving, -0.02);
      m.block(-6, 8, 55, 36, 13, { color: PANEL, roof: '#7d8084', parapet: 0.9, ribs: 1.5, ribColor: tone(hex(PANEL), 0.9), bands: [{ z: 0, h: 1.2, color: '#2b2b2b' }] });
      m.box(-24, -10.6, 0, 3, 1.6, 15, hex('#1e1e1e'));                          // black stair tower
      for (let z = 1; z < 12; z += 3) m.beam([22, -6, z], [22, 4, z + 3], 0.15, C.steelL); // escape stair
      // office block with one semicircular end, dense anthracite fins, pale-teal strip window
      const off = shift(racetrack(-18, 0, 7), -10, -26);
      m.prism(off, 0, 9, FIN, '#55585c');
      m.band(grow(off, 0.1), 7.2, 8.2, '#9fc7c9');
      m.fins([...grow(off, 0.25), grow(off, 0.25)[0]], 0.55, 0, () => [0, 7.1], FIN, 0);
      // generators: four containers stacked two-high in a 9 m steel frame along the north side
      for (const x of [-20, 4]) {
        for (const z of [0.3, 4.9]) m.box(x, 32, z, 6.1, 1.5, 3.5, hex('#f2f2f0'), hex('#dedfe0'));
        for (const sx of [-6.8, 6.8]) for (const sy of [-2, 2]) m.beam([x + sx, 32 + sy, 0], [x + sx, 32 + sy, 9], 0.16, C.steelL);
        m.box(x, 32, 4.4, 7, 2.1, 0.25, C.steelL);
        for (const ex of [-3, 3]) m.cyl(x + ex, 32, 9, 12.5, 0.3, 0.3, 8, C.steelD);
      }
      // white bund with two horizontal diesel tanks (red band)
      m.ring(30, 30, 7, 5, 0, 1.2, hex('#f2f2f0'), 0.25);
      for (const y of [27.5, 32.5]) {
        m.cylAxis([25, y, 1.5], [35, y, 1.5], 1.2, 1.2, 12, hex('#f2f2f0'), true);
        m.cylAxis([29.6, y, 1.5], [30.4, y, 1.5], 1.23, 1.23, 12, hex('#c8262c'), false);
      }
      m.canopy(-24, -30, 26, 6, 2.6, '#f4f2ec');                                   // fabric parking shade
      m.parking(-24, -30, 26, 6);
      for (const [x, y] of [[-46, -34], [44, -34], [44, 36]]) m.beam([x, y, 0], [x, y, 6], 0.08, C.steelD); // CCTV poles
      m.band([[-48, -36], [48, -36], [48, 36], [-48, 36]], 0, 2.4, '#262a30');
    },
  },
  'otech-kom4': {
    kind: 'photo', size: [130, 92, 45],
    ref: 'The Tier III hall is a floor inside the KOM4 office building at Knowledge Oasis Muscat, so this is KOM4, modelled on photos and the architect\'s rendering: an eight-storey crescent of white aluminium and blue-teal glass stripes rising to pointed ends, an oval frame on the front, the blue KOM4 letters and a green-glass roof dome.',
    build(m, g) {
      const WH = '#e8e9ea', TEAL = '#3f8fa6', CORNER = '#2c6e9e';
      m.pad(0, -4, 130, 86, P.paving);
      for (const [x, y, w, d] of [[-38, 30, 34, 14], [38, 30, 34, 14]]) m.pad(x, y, w, d, P.green, -0.01);   // front lawns
      m.parking(0, -38, 50, 12);                                                    // parking behind
      const N = 40, a0 = Math.PI / 2 + 0.585, a1 = Math.PI / 2 - 0.585;
      m.arc(0, -75, 58, 90, a0, a1, N,
        (i, t) => (i >= N - 3 ? 45 : 33 + 11 * Math.abs(2 * t - 1) ** 2),
        (i) => (i >= N - 3 ? CORNER : i % 2 ? TEAL : WH), '#f0f1f2');
      m.box(0, -14, 0, 7, 5, 38, hex(WH));                                          // central core
      m.box(0, -19.06, 2, 1.6, 0.05, 34, hex(TEAL));                                // full-height glass strip at the back
      m.dome(0, -2, 33, 9, '#5f9e86');                                              // green-glass dome
      // oval frame with a white rim on the front centre (artwork left plain)
      const ell = Array.from({ length: 29 }, (_, i) => { const a = (i / 28) * Math.PI * 2; return [Math.cos(a) * 11, 15.8, 17 + Math.sin(a) * 8]; });
      for (let i = 0; i < ell.length - 1; i++) m.beam(ell[i], ell[i + 1], 0.45, hex('#f7f7f5'));
      m.box(0, 15.55, 9.6, 10, 0.05, 14.8, hex('#c9b99a'));
      g.box(0, 15.9, 28.4, 5.2, 0.05, 2.1, hex('#1f5fa8'));                         // KOM4 letters
      m.palms(0, 35, 9, 9);
      m.box(0, 26, 0, 6, 3, 0.6, hex('#1b1d22'));                                   // granite fountain on the plaza
    },
  },
  'otech-wattayah': {
    kind: 'description', size: [66, 48, 10],
    ref: 'The hall sits inside Omantel\'s Wattayah coastal station compound; no photo of the host building was found, so it is modelled in Omantel\'s Ruwi style: a two-storey cream block with a notched Omani parapet, a lattice mast and a generator yard.',
    build(m) { telcoBlock(m, { w: 40, d: 28, h: 10, floors: 2, color: '#e8dec6', mast: 30, notches: true, wall: '#e3d8c0' }); },
  },
  'omantel-tcc': {
    kind: 'photo', size: [72, 66, 13],
    ref: 'Modelled on photos of Omantel\'s Ruwi building: two curved brown drum walls with cream notched bands between three round beige turrets, and the cream transmission tower with three dish platforms and a lit lattice mast rising behind the centre.',
    build(m, g) {
      const BROWN = '#7a5038', CREAM = '#efe5cc', BEIGE = '#d8c7b0', TOWER = '#ede3c8';
      m.pad(0, 0, 72, 66, P.paving);
      m.block(0, 6, 40, 24, 12.5, { color: BEIGE, roof: '#b8a98f', parapet: 0.6 });
      const tur = [[-21, 2.5, 15], [0, 3, 18], [21, 2.5, 15]];
      for (const [x, r, h] of tur) {
        m.cyl(x, -8, 0, h, r, r, 16, BEIGE, true, 0, hex('#c9b79e'));
        for (const z of [4, 8, 12]) m.box(x, -8 - r - 0.04, z, 0.25, 0.06, 1.8, hex('#3b3530')); // slit windows
        for (let k = 0; k < 8; k++) { const a = (k / 8) * Math.PI * 2; m.box(x + Math.sin(a) * r, -8 + Math.cos(a) * r, h, 0.45, 0.45, 0.9, hex(CREAM)); }
      }
      // curved drum walls between the turrets, bulging forward
      for (const [xa, xb] of [[-21, 0], [0, 21]]) {
        const mid = (xa + xb) / 2, half = (xb - xa) / 2, bulge = 4.5;
        const R = (half * half + bulge * bulge) / (2 * bulge), cy = -8 + (R - bulge);
        const span = Math.asin(half / R);
        const pts = Array.from({ length: 11 }, (_, i) => { const a = -Math.PI / 2 - span + (2 * span * i) / 10; return [mid + R * Math.cos(a), cy + R * Math.sin(a)]; });
        m.band(pts, 0, 13, BROWN, false);
        for (const [z0, z1] of [[0, 1.2], [11.8, 13]]) m.band(pts.map(([x, y]) => [x, y - 0.12]), z0, z1, CREAM, false);
        for (let i = 0; i < pts.length - 1; i++) {                                // gridded panels + notches
          m.band([pts[i], pts[i + 1]].map(([x, y]) => [x, y - 0.06]), 6.4, 6.55, '#5e3d2b', false);
          if (i % 2 === 0) m.box(pts[i][0], pts[i][1] - 0.2, 13, 0.5, 0.25, 0.9, hex(CREAM));
        }
      }
      // transmission tower behind the centre turret
      m.cyl(0, 6, 12.5, 46, 2, 2, 14, TOWER);
      for (const z of [28, 34, 40]) {
        m.cyl(0, 6, z, z + 1, 3.5, 3.5, 16, TOWER);
        for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2 + z; m.cylAxis([Math.sin(a) * 2.6, 6 + Math.cos(a) * 2.6, z + 2], [Math.sin(a) * 3.4, 6 + Math.cos(a) * 3.4, z + 2], 0.9, 0.2, 10, hex('#f4f4f2'), true); }
      }
      m.cyl(0, 6, 44, 47.5, 2.8, 3.1, 16, TOWER);
      for (let k = 0; k < 12; k++) { const a = (k / 12) * Math.PI * 2; m.box(Math.sin(a) * 3, 6 + Math.cos(a) * 3, 47.5, 0.45, 0.45, 0.7, hex(TOWER)); }
      m.mast(0, 6, 10, 47.5);
      for (let k = 0; k < 16; k++) {                                                // white ring pergola on the roof
        const a0 = (k / 16) * Math.PI * 2, a1 = ((k + 1) / 16) * Math.PI * 2;
        m.beam([Math.sin(a0) * 7.5, 6 + Math.cos(a0) * 7.5, 15.5], [Math.sin(a1) * 7.5, 6 + Math.cos(a1) * 7.5, 15.5], 0.25, hex('#f6f6f4'));
        if (k % 2 === 0) m.beam([Math.sin(a0) * 7.5, 6 + Math.cos(a0) * 7.5, 12.5], [Math.sin(a0) * 7.5, 6 + Math.cos(a0) * 7.5, 15.5], 0.18, hex('#f6f6f4'));
      }
      // adjoining offices with a notched parapet and the blue / orange sign box
      m.block(0, 25, 46, 12, 10, { color: CREAM, floors: { n: 3, glass: P.glassDark, sides: 'n', sill: 1, head: 1.4 } });
      m.notches(0, 25, 46, 12, 10, CREAM);
      m.box(14, 18.8, 6, 5, 0.25, 3, hex('#f4f4f2'));
      g.box(12, 18.52, 6.6, 2.6, 0.03, 1.8, hex('#0055a5'));
      g.box(16.2, 18.52, 6.6, 1.2, 0.03, 1.8, hex('#f7931e'));
      for (let x = -30; x <= 30; x += 6) m.box(x, -31, 0, 0.5, 0.5, 1.6, hex(BEIGE)); // block piers along the front
      m.band([[-30, -31], [30, -31]], 0.9, 1.0, '#7d8ea3', false);
    },
  },
  'syntys-bawshar': {
    kind: 'photo', size: [90, 84, 15.5],
    ref: 'Modelled on the 2022 aerial photo, construction photos and the site billboard: a white three-storey "picture frame" front over a colonnade, with gold perforated-metal panels, a bronze-framed tiled centre, a white end tower with red dots, giant red ooredoo letters on the roof and a condenser-packed data block behind, on a cut hillside.',
    build(m, g) {
      const WH = '#f1f1ef', GOLD = hex('#b8935a'), BRONZE = hex('#4e3b2e');
      m.pad(0, 0, 90, 84, P.paving);
      m.rock(0, 40, 80, 8, 6, hex('#8a6f55'));                                      // cut slope behind
      m.block(0, 10, 55, 42, 11, { color: WH, roof: '#cdbfa8', bands: [{ z: 0, h: 4.5, color: '#4d4f52' }] });
      m.chillers(0, 10, 10, 4, 11, { dx: 5, dy: 9.5 });                             // ~40 condensers
      for (const [x, y] of [[-24, 26], [-20, 26], [24, 26]]) m.cyl(x, y, 11, 15, 0.9, 0.9, 10, hex('#e9eaec'));
      // front block: colonnade with dark-green glass, then the white frame
      m.box(0, -19, 0, 24, 6.5, 4.5, hex('#24403a'));
      for (let x = -22; x <= 22; x += 4.4) m.box(x, -26.2, 0, 0.35, 0.35, 4.5, hex(WH));
      m.block(0, -19, 50, 16, 11, { z0: 4.5, color: WH, roof: '#e3e3e0', parapet: 0.6 });
      m.ring(0, -19, 25.1, 8.1, 5.2, 0.4, hex('#8d9196'));                          // grey inner band
      m.ring(0, -19, 25.1, 8.1, 14.6, 0.4, hex('#8d9196'));
      for (const x of [-15, 15]) {                                                  // gold perforated panels
        m.box(x, -27.12, 5.6, 7, 0.06, 9, GOLD);
        for (let z = 6.2; z < 14.4; z += 0.8) m.box(x, -27.2, z, 7, 0.03, 0.12, tone(GOLD, 0.78));
      }
      m.box(0, -27.1, 5.6, 5, 0.07, 9, BRONZE);                                     // centre: bronze frame, white tiles
      for (let r = 0; r < 7; r++) for (let c = 0; c < 6; c++) m.box(-3.8 + c * 1.5 + (r % 2) * 0.75, -27.2, 6.1 + r * 1.2, 0.55, 0.04, 0.5, hex('#f4f4f2'));
      m.box(28, -19, 0, 2.5, 2.5, 19, hex(WH), hex('#e3e3e0'));                     // end tower
      for (const s of [-1, 1]) m.box(28 + s * 2.55, -19, 0, 0.1, 2.5, 19, hex('#5a4535'));
      for (let k = 0; k < 7; k++) g.box(27 + (k % 3) * 0.8, -21.56, 14.5 + Math.floor(k / 3) * 0.8, 0.25, 0.03, 0.25, hex('#e2231a'));
      for (let k = 0; k < 7; k++) g.box(-13 + k * 3.4, -26.4, 15.5, 1.2, 0.35, 2.6, OOREDOO_RED); // roof letters
      for (const y of [-6, 0, 6]) m.cylAxis([36, y, 1.5], [44, y, 1.5], 1.3, 1.3, 12, hex('#f2f2f0'), true);
      m.gensets(-38, 8, 3, { len: 5 });
      for (const x of [-30, -18, -6]) m.canopy(x, -36, 10, 6, 2.8, '#d8c8a8');      // fabric parking umbrellas
      m.palms(30, -36, 4, 5);
      m.ring(0, 0, 44, 41, 0, 2.5, hex('#f1f1ef'), 0.22);
    },
  },
  'datamount-al-bandar': {
    kind: 'photo', size: [70, 92, 13],
    ref: 'Modelled on three photos and the architect\'s renderings: a long two-storey building in light-grey cladding with a bronze strip window, a taller graphite entrance block on a raised podium with the blue Datamount logo, a full-height bronze glass wall, white stone fins and an Islamic star-pattern panel, and a slotted graphite tower at one end.',
    build(m, g) {
      const GRAPH = hex('#4a4b4f'), BRONZEGL = '#6b5546', STONE = hex('#e9e6df');
      m.pad(0, 0, 70, 92, P.paving);
      m.parking(0, -39, 54, 10);
      m.block(0, 2, 45, 60, 10.5, { color: '#dcdcda', roof: '#a9aaa8', parapet: 0.6, bands: [{ z: 6.3, h: 1.0, color: BRONZEGL }] });
      m.prism([[-11, -34], [11, -34], [11, -26], [-11, -26]], 0, 1.2, '#58575f', '#77767c'); // podium + steps
      m.block(0, -30, 18, 8, 11.8, { z0: 1.2, color: GRAPH, roof: '#3a3b3f' });
      m.panel(0, -30, 9, 4, 's', -7.5, 0.5, 1.2, 12, hex(BRONZEGL), 1.15);        // bronze glass wall
      for (let z = 2.9; z < 12; z += 1.7) m.box(-3.5, -34.13, z, 4, 0.03, 0.05, P.frame);
      for (const x of [1.6, 2.6]) m.box(x, -34.2, 1.2, 0.18, 0.2, 11.8, STONE);     // stone fins
      m.box(6, -34.1, 1.2, 2.5, 0.08, 11.8, STONE);                                 // star-pattern panel
      for (let r = 0; r < 7; r++) for (let c = 0; c < 3; c++) m.box(4.6 + c * 1.4, -34.17, 2.6 + r * 1.4, 0.4, 0.03, 0.4, hex('#c8c2b6'));
      g.box(-3.5, -34.16, 12.4, 2.2, 0.03, 0.9, hex('#1d6fd1'));                    // logo
      g.box(-1.1, -34.16, 12.4, 0.7, 0.03, 0.9, hex('#39b3e6'));
      m.box(19, 28, 0, 3, 3, 11, GRAPH);                                            // slotted end tower
      for (const x of [18.2, 19.8]) m.box(x, 24.94, 2, 0.25, 0.04, 8, hex('#16171a'));
      for (let x = -32; x <= 32; x += 4) m.box(x, -45, 0, 0.35, 0.35, 2.2, STONE);  // piers + bar fence
      m.band([[-32, -45], [32, -45]], 0.4, 2.0, '#202226', false);
      m.rock(0, 42, 64, 6, 7, hex('#7c6450'));
    },
  },
  'cloud-acropolis-muscat': {
    kind: 'photo', size: [46, 48, 11],
    ref: 'Modelled on the operator\'s own photos of the former Ooredoo data-centre building: a compact two-storey white block under a heavy overhanging top band on curved brackets, a small roof room, a lattice mast, two container generators and dry coolers behind a white wall.',
    build(m, g) {
      const W = hex('#f2f1ec');
      m.pad(0, 0, 46, 48, P.paving);
      m.block(0, 0, 14, 22, 8.5, { color: W, roof: '#d8d6cf' });
      for (const s of [1, -1]) for (let y = -8; y <= 8; y += 4) m.box(s * 7.07, y, 1.5, 0.04, 0.45, 5.5, P.glassDark); // tall narrow windows
      for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) m.box(-1.6 + c * 1.6, -11.07, 4.4 + r * 1.3, 0.7, 0.04, 0.6, hex('#7fb3d5'));
      m.box(0, 0, 8.5, 8.5, 12.5, 2.5, W, hex('#dddbd3'));                          // overhanging top band
      for (let y = -10; y <= 10; y += 3.5) for (const s of [1, -1]) m.beam([s * 7, y, 6.8], [s * 8.3, y, 8.5], 0.18, W);
      m.box(0, 4, 11, 3, 3, 3, W);                                                  // roof room
      g.box(6.5, -12.56, 9.3, 1.4, 0.03, 0.9, hex('#d62828'));                      // red sign corner
      m.mast(14, 12, 30);
      m.gensets(-15, 6, 2, { len: 5 });
      m.box(-15, -13, 0, 3, 3, 2.6, W);                                             // perforated transformer enclosure
      m.chillers(0, 18, 3, 2, 0, { dy: 3.2 });
      m.box(0, 21.8, 0, 8, 0.15, 2.6, W);
    },
  },
  'ooredoo-barka': {
    kind: 'rendering', size: [76, 56, 15],
    ref: 'Still under construction. Modelled on the 2022 rendering published for Ooredoo\'s Barka, Salalah and Sohar groundbreakings (white louvre bands with bronze diamond-motif slats, two tapered white end towers with the red logo); the finished building may differ.',
    build(m, g) {
      m.pad(0, 0, 76, 56, P.gravel);
      m.block(0, 0, 50, 30, 15, { color: '#eeeeec', roof: '#b9b9b6', parapet: 0.6 });
      for (let f = 0; f < 3; f++) {
        for (let z = 1.2 + f * 5; z < 4.6 + f * 5; z += 0.7) for (const s of [1, -1]) m.box(0, s * 15.08, z, 21, 0.05, 0.18, hex('#f6f6f4'));
        for (let x = -20; x <= 20; x += 2.5) m.box(x, -15.12, 2 + f * 5, 0.5, 0.04, 0.5, hex('#7a6450'));
      }
      for (const x of [-25, 25]) {
        m.cyl(x, -15, 0, 19, 2.8, 2.1, 4, '#f6f6f4', true, Math.PI / 4);
        g.box(x, -17.9, 15.5, 1.2, 0.03, 1.2, OOREDOO_RED);
      }
      m.crane(14, 20, 34, 30, 0);
      m.ring(0, 0, 37, 27, 0, 2.4, hex('#d3d6cd'), 0.08);
    },
  },
  'khazaen-kdc': {
    kind: 'description', size: [150, 90, 15], skirt: false,
    ref: 'Planned (8 phases, 45→100 MW on a 55,000 m² site, operations targeted for 2028); no design published. The translucent hall and generator yard are only a guess at the first phase.',
    build(m) {
      m.block(-10, 0, 120, 45, 15, { color: '#c9cccf' });
      m.gensets(-10, 34, 12, { len: 5 });
    },
  },

  /* ---------------- North Al Batinah / interior (photo research, Nov 2026) */
  'syntys-sohar-2': {
    kind: 'photo', size: [96, 66, 21.5],
    ref: 'Modelled on the photo from Ooredoo\'s November 2024 launch (the same shot DCD and Baxtel use): pinstriped white bands, a checkerboard wing, a blue-glass drum behind white fins, an arched roof screen and a white portal frame.',
    build(m, g) {
      const BAND = '#dcdfe4', PIN = '#7a7e85', CH = hex('#3e4652'), WH = hex('#e6eaee'), BLUE = '#23589a';
      m.pad(0, 0, 96, 66, P.gravel);
      m.pad(6, -25, 80, 12, P.paving);
      const out = racetrack(-33, 14, 14);                 // 61 × 28 m, drum radius 14 m at the east end
      m.prism(grow(out, -1.4), 0, 5, '#2b3440', '#3b4049');  // recessed ground floor glazing
      m.prism(out, 5, 21.5, '#59616c', '#8d949c');          // building mass behind the cladding
      // three pinstriped bands
      for (const z of [5, 12, 19]) {
        m.band(grow(out, 0.35), z, z + 2.5, BAND);
        m.prism(grow(out, 0.36), z + 2.48, z + 2.5, BAND);
        for (const dz of [0.7, 1.2, 1.7]) m.band(grow(out, 0.37), z + dz, z + dz + 0.1, PIN);
      }
      // blue glass: the drum and the east half of the long facades
      const drum = out.slice(1, out.length - 1);
      for (const [z0, z1] of [[7.5, 12], [14.5, 19]]) {
        m.band(grow(drum, 0.15), z0, z1, BLUE, false);
        for (const s of [1, -1]) m.box(6, s * 14.15, z0, 8, 0.04, z1 - z0, col(BLUE));
      }
      // white "barcode" fins in front of the upper drum glass, and over part of the lower wing
      m.fins(grow([[-2, -14], ...drum, [-2, 14]], 0.9), 1.15, 14.5, (i) => (i % 3 === 0 ? [0.2, 4.3] : i % 3 === 1 ? [1.2, 4.3] : [0.2, 3.2]));
      m.fins([[-30, -14.9], [-14, -14.9]], 1.0, 7.5, (i) => (i % 2 ? [0.4, 4.4] : [1.4, 4.4]));
      // checkerboard cladding on the west wing (2 rows per floor, a few blue squares)
      const sq = 2.25;
      for (const [z0] of [[7.5], [14.5]]) {
        for (let r = 0; r < 2; r++) {
          for (let k = 0; k < 14; k++) {
            const x = -33 + sq / 2 + k * sq;
            const c = (k + r) % 7 === 3 ? col(BLUE) : (k + r) % 2 ? CH : WH;
            for (const s of [1, -1]) m.box(x, s * 14.12, z0 + r * sq, sq / 2 - 0.04, 0.05, sq - 0.08, c);
          }
          for (let k = 0; k < 12; k++) {
            const y = -14 + sq / 2 + k * sq + 0.5;
            m.box(-33.12, y, z0 + r * sq, 0.05, sq / 2 - 0.04, sq - 0.08, (k + r) % 2 ? CH : WH);
          }
        }
      }
      // arched perforated screen on the roof of the west wing, with plant behind it
      for (const s of [1, -1]) m.fins([[-31, s * 13.6], [-1, s * 13.6]], 0.8, 21.5, (i) => [0, 0.6 + 3.8 * Math.sin(Math.PI * Math.min(1, (i * 0.8) / 30))], '#eef1f4', 0);
      m.chillers(-16, 0, 6, 2, 21.5, { dy: 8 });
      m.box(-30, 0, 21.5, 2, 3, 3.2, WH);                    // stair core
      // big white portal frame beside the drum
      m.box(33, -9, 11, 7.2, 5.8, 1.2, WH);
      m.box(26.2, -9, 0, 0.6, 5.8, 11, WH);
      m.box(39.8, -9, 0, 0.6, 5.8, 11, WH);
      // boundary wall, gate, guard post, sign box with the red wordmark, young palms
      m.ring(0, 0, 48, 33, 0, 2.7, hex('#d9dce4'), 0.25);
      m.box(48.3, -22, 0, 0.15, 4.5, 2.4, hex('#c9ccd2'));
      m.box(43, -28, 0, 1.6, 1.6, 3, WH);
      m.box(14, -33.7, 0, 4.6, 0.6, 2.9, WH);
      g.box(14, -34.36, 0.95, 3.6, 0.03, 1.0, OOREDOO_RED);
      m.palms(-12, -29.5, 5, 7);
      // generator yard behind the building (not in the photo; every 10 MW site has one)
      m.gensets(-12, 24, 7, { len: 5 });
      m.tanks(24, 25, 2, { len: 6 });
    },
  },
  'syntys-sohar-1': {
    kind: 'description', size: [70, 49, 10],
    ref: 'No public exterior photo found. Built in 2009 as one of the operator\'s first data rooms, probably inside its Sohar switch building, so it is modelled as a two-storey telecom block with a mast, as the photo research suggested.',
    build(m) { telcoBlock(m, { w: 40, d: 25, h: 9, floors: 2, color: '#ece6d8', mast: 40, wall: '#e3dccb' }); },
  },
  'syntys-nizwa': {
    kind: 'description', size: [70, 49, 10],
    ref: 'No public exterior photo found; modelled as the operator\'s regional two-storey switch building in sand-beige render.',
    build(m) { telcoBlock(m, { w: 40, d: 25, h: 9, floors: 2, color: '#e3d5b8', mast: 36, wall: '#d9c9a8' }); },
  },
  'cloud-acropolis-nizwa': {
    kind: 'description', size: [44, 34, 5],
    ref: 'A 4-rack disaster-recovery room inside someone else\'s building (no exterior photo), modelled as a small light-industrial unit.',
    build(m) {
      m.pad(0, 0, 44, 34, P.gravel);
      m.block(0, 0, 20, 12, 5, { color: '#d9cbb0', parapet: 0.6, floors: { n: 1, glass: P.glassDark, sides: 's', sill: 1.2, head: 1.1, inset: 3 } });
      for (let i = 0; i < 4; i++) m.box(-6 + i * 4, 1, 5, 0.6, 0.5, 0.8, C.chiller);
      m.parking(0, -11, 20, 6);
    },
  },
  'datamount-jebel-akhdar': {
    kind: 'description', size: [110, 90, 13],
    ref: 'No public exterior photo found. Sized from the launch coverage (≈9,000 m² of floor area for ≈1,000 racks on a 28,000 m² plot at ~2,000 m on Jebel Akhdar): a two-storey stone-coloured block on a terraced rock platform.',
    build(m) {
      m.pad(0, 0, 110, 90, P.rock);
      m.prism([[-50, -40], [50, -40], [50, 40], [-50, 40]], -2.5, 0.05, P.rockD, hex('#8c7b68'));   // terrace
      m.block(-6, 4, 75, 60, 12, { color: '#cdbb9c', parapet: 1.2, ribs: 7.5, ribColor: hex('#bba98a'), floors: { n: 2, glass: P.glassDark, sides: 's', sill: 2, head: 1.2, inset: 6 } });
      m.chillers(-6, 4, 9, 3, 12, { dy: 9 });
      m.gensets(-6, -33, 8, { len: 4.5 });
      m.tanks(42, 30, 2, { len: 5 });
      m.rock(44, -30, 16, 14, 7);
      m.ring(0, 0, 55, 45, 0, 2.6, C.fence, 0.12);
    },
  },
  'otech-ibri': {
    kind: 'description', size: [68, 50, 7],
    ref: 'Oracle\'s second cloud region runs on Oracle hardware inside Otech\'s Ibri site; no exterior photo found, so it is modelled as a single-storey white data hall with a generator yard.',
    build(m) {
      m.pad(0, 0, 68, 50, P.gravel);
      m.block(-6, 0, 40, 25, 7, { color: '#ede6d6', parapet: 0.8, ribs: 4, glazing: [{ side: 's', x0: -16, x1: -9, z0: 0, z1: 3, color: P.glass, mullion: 1.2 }] });
      m.chillers(-6, 0, 5, 2, 7, { dy: 7 });
      m.gensets(22, -6, 2, { len: 5 });
      m.tanks(23, 13, 1, { len: 4 });
      m.ring(0, 0, 34, 25, 0, 2.4, C.fence, 0.1);
    },
  },
  'otech-firq': {
    kind: 'photo', size: [86, 64, 12.5],
    ref: 'Modelled on the March 2025 construction-site photos (cream render with a projecting cornice, block enclosures, corrugated hoarding) and the published plan of ≈350 kW of on-site solar. Still under construction, so a crane stands on site.',
    build(m) {
      m.pad(0, 0, 86, 64, P.gravel);
      m.block(-6, 4, 50, 35, 12, { color: '#e2d8c0', parapet: 0.5, ribs: 6.25, ribColor: hex('#d2c7ad'), bands: [{ z: 11.2, h: 0.9, color: '#efe7d3' }],
        floors: { n: 2, glass: P.glassDark, sides: 's', sill: 2.2, head: 1.1, inset: 5 } });
      m.solar(-6, 4, 46, 31, 12.5, { rowD: 2.2, gap: 1.2 });
      m.solar(26, -18, 22, 18, 3.2, { rowD: 2.4, gap: 0.6 });                     // solar carport
      for (const x of [17, 35]) for (const y of [-26, -10]) m.beam([x, y, 0], [x, y, 3.2], 0.15, C.steelL);
      m.box(-28, -22, 0, 4, 3, 3, hex('#9b9c98'));                                // block enclosures
      m.box(-18, -22, 0, 3, 3, 3, hex('#9b9c98'));
      m.containers(30, 20, 1, 2, { color: '#e9eef1', fans: false });              // site offices
      m.crane(20, 18, 38, 36, Math.PI);
      m.ring(0, 0, 43, 32, 0, 2.4, hex('#d3d6cd'), 0.08);                          // corrugated hoarding
    },
  },
  'otech-duqm': {
    kind: 'description', size: [64, 50, 7],
    ref: 'No public exterior photo found (the 2018 opening shows a glazed lobby and white rack aisles), so it is modelled as a single-storey white block with a glazed entrance in the Duqm desert.',
    build(m) {
      m.pad(0, 0, 64, 50, P.sand);
      m.block(-4, 2, 35, 25, 7, { color: '#eeeae2', parapet: 0.7, ribs: 3.5, glazing: [{ side: 's', x0: -6, x1: 6, z0: 0, z1: 5, color: P.glass, mullion: 1.5 }] });
      m.canopy(-4, -13, 12, 4, 4.4);
      m.chillers(-4, 2, 4, 2, 7, { dy: 7 });
      m.gensets(20, 4, 2, { len: 5 });
      m.parking(-6, -19, 26, 8);
      m.ring(0, 0, 32, 25, 0, 2.4, C.fence, 0.1);
    },
  },
  /* ---------------- Dhofar */
  'eqx-sn1': {
    kind: 'description', size: [66, 54, 11],
    ref: 'No exterior photo has been published (only launch-stage pictures). Sized from the 810 m² of server space plus plant rooms: a two-storey grey-panelled block with the Equinix red logo, rooftop chillers and a generator yard, at a cable landing site.',
    build(m, g) {
      m.pad(0, 0, 66, 54, P.paving);
      m.block(-6, 2, 40, 30, 11, { color: '#c9cccf', parapet: 1.1, ribs: 2.5, ribColor: hex('#b5b9bd'),
        glazing: [{ side: 's', x0: 8, x1: 16, z0: 0, z1: 4.2, color: P.glass, mullion: 1.3 }] });
      g.box(-6 + 4, 2 - 15.12, 7.4, 4.2, 0.03, 1.1, hex('#e31b23'));             // logo band
      m.chillers(-8, 2, 5, 2, 11, { dy: 8 });
      m.gensets(22, 6, 3, { len: 5 });
      m.tanks(24, -14, 1, { len: 5 });
      m.box(-28, -20, 0, 1.6, 1.6, 0.6, C.concrete);                               // beach manhole
      m.ring(0, 0, 33, 27, 0, 2.6, C.fence, 0.08);
    },
  },
  'syntys-salalah': {
    kind: 'rendering', size: [84, 64, 15],
    ref: 'Modelled on Ooredoo\'s 2022 site-board renderings and the entrance photo from the August 2025 opening: a three-storey block on a raised plinth with pixel-pattern bands, a glazed set-back centre bay, a white corner tower carrying the red logo, and telecom masts on the compound.',
    build(m, g) {
      const CHAR = hex('#2e3440'), PIX = hex('#e6e6e4');
      m.pad(0, 0, 84, 64, P.paving);
      m.parking(-4, -26, 46, 9);
      m.prism([[-30, -20], [26, -20], [26, 18], [-30, 18]], 0, 1.2, '#58575f', '#8a8780');  // plinth
      m.block(-2, -1, 55, 35, 15, { z0: 1.2, color: '#e6e6e4', roof: '#7c8087', parapet: 1.0 });
      // pixel / checker bands framed in charcoal, three storeys
      for (let f = 0; f < 3; f++) {
        const z0 = 1.2 + f * 4.6 + 0.9;
        for (const s of [1, -1]) {
          m.box(-2, -1 + s * 17.6, z0 - 0.35, 27.6, 0.06, 0.3, CHAR);
          for (let k = 0; k < 24; k++) {
            const x = -28.5 + k * 2.3;
            if (x > -8 && x < 6) continue;                                            // centre bay
            m.box(x, -1 + s * 17.58, z0 + ((k + f) % 3) * 0.9, 0.9, 0.05, 0.8, (k + f) % 2 ? CHAR : PIX);
          }
        }
      }
      // set-back glazed centre bay with a full-width entrance canopy
      m.box(-1, -18.4, 1.2, 7, 0.4, 13.6, hex('#2f3a48'));
      for (let x = -7.5; x <= 5.5; x += 1.6) m.box(x, -18.85, 1.2, 0.05, 0.05, 13.6, P.frame);
      m.box(-1, -21.5, 5.4, 20, 2.8, 0.45, hex('#f2f2f0'));
      m.box(-1, -21.6, 0, 6, 2.5, 1.2, hex('#58575f'));                            // granite steps
      // white corner tower with the red logo and a vertical red graphic
      m.box(21.5, -14.5, 1.2, 4.5, 4, 17.8, hex('#f4f4f2'), hex('#e6e6e4'));
      g.box(21.5, -18.56, 12.5, 3.4, 0.03, 1.6, hex('#e52d3a'));
      g.box(24.2, -18.56, 2.4, 0.5, 0.03, 9.2, hex('#e52d3a'));
      g.box(-20, -18.66, 1.6, 9, 0.03, 0.9, hex('#e52d3a'));                       // red sign band
      m.chillers(-14, 4, 4, 2, 16.2, { dy: 8 });
      m.mast(33, 22, 36);
      m.mast(-36, 24, 30);
      m.palms(-4, -31.5, 7, 6.5);
      m.box(36, -27, 0, 2, 2, 3, hex('#f4f4f2'));                                  // gatehouse
      m.ring(0, 0, 42, 32, 0, 2.4, hex('#d9d5cf'), 0.2);
    },
  },
  'exahertz-sfz': {
    kind: 'photo', size: [84, 62, 3.6],
    ref: 'Modelled on the August 2023 drone photo of the 11 MW pilot yard: white 20-ft water-cooled mining containers paired with blue-framed fan coolers like piano keys, a line of transformer boxes, sectional water tanks and two small kiosks inside a dark-green mesh fence.',
    build(m) {
      const WHITE = hex('#eef1f0'), BLUE = hex('#2f5fc8'), COIL = hex('#9aa39c'), FAN = hex('#3a3f45');
      m.pad(0, 0, 84, 62, hex('#d9925f'));                                         // ochre ground
      m.pad(4, -8, 74, 24, hex('#dccfbd'), -0.02);                                 // long arm
      m.pad(-20, 14, 36, 28, hex('#dccfbd'), -0.02);                               // head
      const pair = (x, y) => {                                                     // container + cooler, long axis north-south
        m.box(x - 1.3, y, 0, 1.2, 3.05, 2.9, WHITE, tone(WHITE, 0.9));
        for (let k = -2; k <= 2; k++) m.box(x - 1.3 + 1.21, y + k * 1.2, 0.2, 0.02, 0.06, 2.5, tone(WHITE, 0.82)); // corrugation
        m.box(x + 1.25, y, 0, 1.15, 2.5, 2.6, COIL, COIL);
        for (const fy of [-1.6, 0, 1.6]) m.cyl(x + 1.25, y + fy, 2.6, 2.75, 0.7, 0.7, 10, FAN);
        m.box(x + 1.25, y + 2.5, 0, 1.15, 0.08, 2.6, BLUE); m.box(x + 1.25, y - 2.5, 0, 1.15, 0.08, 2.6, BLUE);
      };
      for (let i = 0; i < 7; i++) pair(-12 + i * 7, -10);
      for (let i = 0; i < 3; i++) pair(-32 + i * 7, 9);
      for (let i = 0; i < 8; i++) m.box(-14 + i * 7, 1, 0, 1.5, 1.2, 2.4, WHITE, tone(WHITE, 0.9)); // transformer boxes
      for (const y of [22, 17.5]) m.box(-10, y, 0, 6.5, 1.75, 3, WHITE, tone(WHITE, 0.92));   // sectional water tanks
      for (const x of [-30, -22]) m.shed(x, 21, 6, 8, 2.6, { color: '#f1f2f0', roof: '#e3e5e2', rise: 0.9, ribs: 0 });
      for (const [x, y] of [[-36, 4], [-36, 8]]) m.cyl(x, y, 0, 3, 1.2, 1.2, 10, WHITE);
      m.band([[-38, 0], [-38, 28], [-2, 28], [-2, 4], [41, 4], [41, -20], [-34, -20], [-34, 0]], 0, 2.4, '#2f5a3f');
    },
  },
  'gdc-dhofar': {
    kind: 'photo', size: [270, 170, 6],
    ref: 'Modelled on the April 2025 drone photo of the Mirbat site: rows of small mining container units (mint and white roofs, dark fan ends) with transformer units between them, and a back compound with charcoal containers, a white hall, a substation and the stacked black site office.',
    build(m, g) {
      const SIDE = hex('#6e8278'), MINT = hex('#a8d8cc'), WH = hex('#eef3f0'), FAN = hex('#1a1f24'), CHAR = hex('#3e4747');
      m.pad(0, 0, 270, 170, hex('#c9b294'));
      for (let r = 0; r < 16; r++) {
        const y = -62 + r * 8.2;
        const roof = r % 3 === 1 ? WH : MINT;
        for (let k = 0; k < 22; k++) {
          const x = -118 + k * 9.6;
          if (k % 6 === 5) { m.box(x, y, 0, 1.6, 1.1, 2.4, hex('#2b3036')); continue; } // transformer unit
          m.box(x, y, 0, 4.3, 1.25, 2.9, SIDE, roof);
          m.box(x + 4.33, y, 0.2, 0.04, 1.15, 2.5, FAN);                             // fan end
        }
      }
      // back compound: charcoal containers, hall, substation, control block, cabins
      for (const x of [104, 120]) m.containers(x, 50, 1, 9, { color: CHAR, dx: 13.5, dy: 2.7, fans: false });
      m.block(118, 18, 30, 18, 8, { color: '#d8dcd2', parapet: 0.5, ribs: 2.5 });
      for (let i = 0; i < 4; i++) {                                                // substation gantries
        const x = 100 + i * 8;
        m.beam([x, -10, 0], [x, -10, 9], 0.2, C.steel); m.beam([x, -2, 0], [x, -2, 9], 0.2, C.steel);
        m.beam([x, -10, 9], [x, -2, 9], 0.15, C.steel);
        m.box(x, -6, 0, 1.5, 1.5, 3, C.trafo);
      }
      m.block(120, -40, 16, 10, 7, { color: '#9aa0a3', parapet: 0.4, floors: { n: 2, glass: P.glassDark, sides: 's', sill: 1, head: 1.2 } });
      // stacked black site office: the upper container overhangs one end, glass end window
      m.box(-110, 74, 0, 6.1, 1.25, 2.9, hex('#1e2124'));
      m.box(-107, 74.9, 2.9, 6.1, 1.25, 2.9, hex('#1e2124'));
      m.box(-100.86, 74.9, 3.2, 0.04, 1.1, 2.3, P.glass);
      m.beam([-102, 73.7, 0], [-102, 73.7, 2.9], 0.12, hex('#1e2124'));
      g.box(-107, 73.62, 4.1, 1.1, 0.03, 1.1, hex('#2ec4e6'));                     // logo
      g.box(-105.5, 73.62, 4.1, 0.5, 0.03, 0.5, hex('#e0218a'));
      g.box(-108.5, 73.62, 4.1, 0.5, 0.03, 0.5, hex('#f5d000'));
      m.band([[-134, -80], [134, -80], [134, 84], [-134, 84]], 0, 2.2, C.fence);
    },
  },
  /* ---------------- announced campuses: no design published, translucent scale guesses */
  'mubbadrah-salalah': {
    skirt: false,
    kind: 'description', size: [330, 240, 16],
    ref: 'Announced; no design has been published. The translucent massing (four AI halls of ~200 × 60 m, a substation and a solar and battery field) is only a guess at the scale of a 400 MW campus.',
    build(m) {
      for (let i = 0; i < 4; i++) m.block(-40, -84 + i * 56, 200, 46, 16, { color: '#d9dcdf' });
      m.solar(118, 0, 80, 200, 0, { rowD: 3, gap: 4 });
      m.transformers(-150, -100, 6);
    },
  },
  'yamna-salalah': {
    skirt: false,
    kind: 'description', size: [240, 170, 16],
    ref: 'Announced; no design has been published. The translucent massing (two halls of ~150 × 60 m and rows of battery containers) is only a guess at its scale.',
    build(m) {
      for (let i = 0; i < 2; i++) m.block(-40, -40 + i * 76, 150, 60, 16, { color: '#d9dcdf' });
      m.containers(80, 0, 3, 14, { color: '#e7e9ec', fans: false, dx: 14, dy: 8 });
    },
  },
  'gdc-sohar': {
    skirt: false,
    kind: 'description', size: [300, 150, 3],
    ref: 'Announced on a 45,000 m² plot; no design published. Shown, translucent, as rows of container units like the operator\'s Mirbat site — only a guess.',
    build(m) {
      for (let r = 0; r < 12; r++) for (let k = 0; k < 24; k++) m.box(-130 + k * 11, -60 + r * 11, 0, 4.3, 1.25, 2.9, hex('#a8d8cc'));
    },
  },
  'upa-sohar': {
    skirt: false,
    kind: 'description', size: [60, 40, 10],
    ref: 'A 25,000 m² lease announced in 2022 with no sign it was built; shown as one translucent 60 × 40 m box — only a guess.',
    build(m) { m.block(0, 0, 60, 40, 10, { color: '#d9dcdf' }); },
  },
  'ooredoo-qalhat': {
    kind: 'description', size: [56, 42, 6],
    ref: 'No public photo of the station itself, so it is modelled as a typical windowless cable landing station with a generator, fuel tank and the beach manhole on the seaward side.',
    build(m) {
      m.pad(0, 0, 56, 42, P.gravel);
      m.block(-2, 0, 30, 20, 6, { color: '#ece6d8', parapet: 0.6, ribs: 3 });
      m.box(-2, -10.1, 0, 1.2, 0.08, 2.4, hex('#8a8f96'));                         // door
      m.chillers(-2, 0, 3, 1, 6);
      m.gensets(18, -6, 1, { len: 5 });
      m.tanks(19, 8, 1, { len: 4 });
      m.box(-22, -14, 0, 1.6, 1.6, 0.6, C.concrete);                               // beach manhole
      m.ring(0, 0, 28, 21, 0, 2.2, C.fence, 0.06);
    },
  },
};

/* ------------------------------------------------------------------ meshes */
const cache = new Map();
/** { mesh, glow, h, size } for a facility id, or null if it has no specific look. */
export function lookMesh(id) {
  if (cache.has(id)) return cache.get(id);
  const L = LOOKS[id];
  let out = null;
  if (L) {
    // signs and logos go into the solid mesh too: drawn additively they vanish against light walls and sky
    const m = new DB(), g = m;
    L.build(m, g);
    // foundation skirt below the site slab, so the model doesn't float where the ground slopes away
    if (L.skirt !== false) m.box(0, 0, -60, L.size[0] / 2 - 0.3, L.size[1] / 2 - 0.3, 59.95, tone(P.gravel, 0.55));
    out = { mesh: m.build(), glow: null, h: L.size[2], size: L.size, ref: L.ref, kind: L.kind || 'photo' };
  }
  cache.set(id, out);
  return out;
}
export const hasLook = (id) => !!LOOKS[id];
export { P as DC_PALETTE, hex };
