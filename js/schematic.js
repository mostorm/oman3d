// SVG drawings for the "Inside" sections of the detail panels.
import { TECHS } from './config.js';
import { esc, rgb } from './util.js';
import { STRUCTS, MOUNTS, roofHeight, GUY } from './models.js';

const W = 360, GY = 300; // canvas width, ground line

/**
 * Elevation drawing of a tower site with its equipment, to scale vertically.
 * ctx: { year, nrOn, hub: {name, km} | null, power: {label}, ops: [{op, c}] }
 */
export function towerSVG(s, ctx) {
  const st = STRUCTS[s.struct], M = MOUNTS[s.struct];
  const H = s.height;
  const beacon = (s.struct === 0 && H >= 45) || s.struct === 4;
  const topM = M.beacon(H) + 1;
  const k = (GY - 34) / topM;                       // px per metre (vertical)
  const y = (m) => GY - m * k;
  const cx = s.struct === 2 ? 118 : 112;
  const kx = Math.min(k * (s.struct === 4 ? 1.6 : 2.0), 9); // horizontal exaggeration keeps thin parts readable
  const out = [];
  const callouts = [];
  const steel = '#9fb0c8', steelD = '#64748b';

  // ruler
  const step = topM > 60 ? 20 : topM > 28 ? 10 : 5;
  out.push(`<line x1="30" y1="${GY}" x2="30" y2="${y(Math.floor(topM / step) * step)}" class="sx-rule"/>`);
  for (let m = 0; m <= topM; m += step) {
    out.push(`<line x1="26" y1="${y(m)}" x2="30" y2="${y(m)}" class="sx-rule"/><text x="22" y="${y(m) + 3}" class="sx-tick" text-anchor="end">${m}</text>`);
  }
  out.push(`<text x="22" y="${y(Math.floor(topM / step) * step) - 9}" class="sx-tick" text-anchor="end">m</text>`);

  // ground + compound fence
  out.push(`<rect x="34" y="${GY}" width="${W - 34}" height="12" class="sx-ground"/>`);
  out.push(`<line x1="34" y1="${GY}" x2="${W - 4}" y2="${GY}" class="sx-gline"/>`);
  if (s.struct !== 2) {
    const fx = Math.min(8.6 * kx, 92);
    out.push(`<path d="M${cx - fx} ${GY} v-${2.2 * k + 2} M${cx + fx} ${GY} v-${2.2 * k + 2} M${cx - fx} ${GY - 2.2 * k - 2} H${cx + fx}" class="sx-fence"/>`);
  }

  // structure
  let halfAt = () => 0.8 * kx; // half-width of the structure at a height (px)
  if (s.struct === 0) {
    const zs = H / st.refH, taper = 0.8 * H, b = 3.6 * kx, t = 0.85 * kx;
    halfAt = (m) => (m >= taper ? t : b + (t - b) * (m / taper));
    const lv = [0, 7, 13.5, 19.5, 25, 30, 34, 36, 40.5, 45].map((v) => v * zs);
    out.push(`<path d="M${cx - b} ${GY} L${cx - t} ${y(taper)} L${cx - t} ${y(H)} M${cx + b} ${GY} L${cx + t} ${y(taper)} L${cx + t} ${y(H)}" stroke="${steel}" stroke-width="2" fill="none"/>`);
    for (let i = 0; i < lv.length - 1; i++) {
      const a = lv[i], c = lv[i + 1];
      out.push(`<path d="M${cx - halfAt(a)} ${y(a)} L${cx + halfAt(c)} ${y(c)} M${cx + halfAt(a)} ${y(a)} L${cx - halfAt(c)} ${y(c)} M${cx - halfAt(c)} ${y(c)} H${cx + halfAt(c)}" stroke="${steel}" stroke-width=".9" opacity=".8"/>`);
    }
    out.push(`<rect x="${cx - t - 0.95 * kx}" y="${y(H * 0.88) - 2}" width="${2 * (t + 0.95 * kx)}" height="3" fill="${steelD}"/>`);
  } else if (s.struct === 1) {
    const r0 = 0.58 * kx, r1 = 0.28 * kx;
    halfAt = (m) => r0 + (r1 - r0) * (m / H);
    out.push(`<path d="M${cx - r0} ${GY} L${cx - r1} ${y(H)} H${cx + r1} L${cx + r0} ${GY} Z" fill="url(#sxSteel)" stroke="${steel}" stroke-width=".8"/>`);
    out.push(`<rect x="${cx - 1.6 * kx}" y="${y(H * 0.9 - 1.45)}" width="${3.2 * kx}" height="2.5" fill="${steelD}"/>`);
  } else if (s.struct === 2) {
    const hb = roofHeight(H), bx = 7 * Math.min(kx, 6.5);
    halfAt = (m) => (m <= hb + 0.5 ? bx : 0.6 * kx);
    out.push(`<rect x="${cx - bx}" y="${y(hb)}" width="${2 * bx}" height="${GY - y(hb)}" fill="#1e2a44" stroke="#3b4d72"/>`);
    const floors = Math.max(3, Math.round(hb / 3.4));
    for (let f = 0; f < floors; f++) {
      const fy = y(((f + 0.35) / floors) * hb);
      for (let w = 0; w < 6; w++) {
        const lit = (s.i * 7 + f * 3 + w * 5) % 7 < 3;
        out.push(`<rect x="${cx - bx + 5 + w * ((2 * bx - 10) / 6)}" y="${fy - 5}" width="${(2 * bx - 10) / 6 - 3}" height="5" fill="${lit ? '#f4d18c' : '#3b5079'}" opacity="${lit ? 0.85 : 0.7}"/>`);
      }
    }
    out.push(`<line x1="${cx + 3}" y1="${y(hb)}" x2="${cx + 3}" y2="${y(H + 1.6)}" stroke="${steel}" stroke-width="2"/>`);
    out.push(`<rect x="${cx - bx + 6}" y="${y(hb + 2.6)}" width="${4 * kx}" height="${2.6 * k}" fill="#33415c"/>`);
  } else if (s.struct === 3) {
    const r0 = 0.54 * kx, r1 = 0.34 * kx;
    halfAt = (m) => r0 + (r1 - r0) * (m / H);
    out.push(`<path d="M${cx - r0} ${GY} L${cx - r1} ${y(H)} H${cx + r1} L${cx + r0} ${GY} Z" fill="#6b4a2e"/>`);
    for (let m = 1; m < H; m += 1.4) out.push(`<line x1="${cx - halfAt(m)}" y1="${y(m)}" x2="${cx + halfAt(m)}" y2="${y(m) - 1.5}" stroke="#4a321f" stroke-width="1"/>`);
    const ty = y(H);
    for (let f = 0; f < 11; f++) {
      const a = -1 + (f / 10) * 2;
      const len = 52 - Math.abs(a) * 10;
      const ex = cx + a * len, ey = ty + 10 + Math.abs(a) * 22;
      out.push(`<path d="M${cx} ${ty} Q${cx + a * len * 0.5} ${ty - 16 + Math.abs(a) * 6} ${ex} ${ey}" stroke="${f % 2 ? '#4f9a46' : '#3d7f38'}" stroke-width="${3.2 - Math.abs(a)}" fill="none" stroke-linecap="round"/>`);
    }
    for (let d = 0; d < 3; d++) out.push(`<circle cx="${cx - 5 + d * 5}" cy="${ty + 9}" r="2.4" fill="#d9902e"/>`);
  } else {
    const r = 1.1 * kx;
    halfAt = () => r;
    for (let b = 0; b < 7; b++) {
      out.push(`<rect x="${cx - r}" y="${y(((b + 1) / 7) * H)}" width="${2 * r}" height="${(H / 7) * k}" fill="${b % 2 ? '#eef0f3' : '#e5483a'}"/>`);
    }
    for (const f of GUY.levels) {
      for (const sgn of [-1, 1]) out.push(`<line x1="${cx}" y1="${y(f * H)}" x2="${cx + sgn * Math.min(GUY.anchorR * kx * 0.5, 96)}" y2="${GY}" stroke="#cbd5e1" stroke-width=".7" opacity=".7"/>`);
    }
    out.push(`<text x="${cx}" y="${GY + 23}" class="sx-note" text-anchor="middle">guy anchors ${GUY.anchorR} m out</text>`);
  }

  // lightning rod + aviation light
  const rodTop = M.beacon(H);
  out.push(`<line x1="${cx}" y1="${y(H)}" x2="${cx}" y2="${y(rodTop)}" stroke="${steel}" stroke-width="1.2"/>`);
  if (beacon) {
    out.push(`<circle cx="${cx}" cy="${y(rodTop)}" r="7" fill="#ff3b30" opacity=".25" class="sx-blink"/><circle cx="${cx}" cy="${y(rodTop)}" r="2.8" fill="#ff5a4f" class="sx-blink"/>`);
    callouts.push({ y: y(rodTop), x: cx + 4, text: 'Aviation light', sub: 'structures ≥ 45 m' });
  }

  // antennas, seen from the south: azimuth decides left/right and front/back
  const pz = M.panelZ(H);
  const ph = Math.max(2.4 * k, 9);
  const half = halfAt(pz);
  const order = Array.from({ length: s.sectors }, (_, i) => i).sort((a, b) => Math.cos(((s.az0 + (b * 360) / s.sectors) * Math.PI) / 180) - Math.cos(((s.az0 + (a * 360) / s.sectors) * Math.PI) / 180));
  for (const i of order) {
    const az = s.az0 + (i * 360) / s.sectors;
    const r = (az * Math.PI) / 180;
    const back = Math.cos(r) > 0.2; // facing north = away from the viewer
    const op = s.ops[i % s.ops.length]?.op;
    const px = cx + Math.sin(r) * (half + 0.9 * kx + 3);
    const w = 3 + 3 * Math.abs(Math.cos(r));
    out.push(`<rect x="${px - w / 2}" y="${y(pz) - ph / 2}" width="${w}" height="${ph}" rx="1" fill="${rgb(op?.color || [200, 200, 200])}" opacity="${back ? 0.45 : 1}" stroke="#0b1020" stroke-width=".6"/>`);
    if (ctx.nrOn && !back) out.push(`<rect x="${px - 3}" y="${y(pz - 1.85) - 3}" width="6" height="${Math.max(0.9 * k, 5)}" rx="1" fill="${rgb(TECHS[3].color)}" stroke="#0b1020" stroke-width=".6"/>`);
  }
  const techs = TECHS.filter((_, t) => s.techMask[ctx.yi] & (1 << t)).map((t) => t.key).join(' · ');
  callouts.push({ y: y(pz), x: cx + half + 10, text: `${s.sectors} antenna${s.sectors > 1 ? 's' : ''} @ ${Math.round(pz)} m`, sub: techs });
  if (ctx.nrOn) callouts.push({ y: y(pz - 1.85), x: cx + half + 8, text: '5G massive-MIMO', sub: `since ${s.nrYear} (simulated)` });

  // backhaul
  if (s.backhaul === 1) {
    const dz = M.dishZ(H), east = ((s.hubBearing ?? 90) % 360) < 180;
    const dx = cx + (east ? 1 : -1) * (halfAt(dz) + 1.3 * kx + 4);
    out.push(`<ellipse cx="${dx}" cy="${y(dz)}" rx="2.6" ry="${Math.max(0.62 * k * 1.4, 5)}" fill="#e2e8f0" stroke="#94a3b8"/><line x1="${dx}" y1="${y(dz)}" x2="${dx + (east ? 7 : -7)}" y2="${y(dz)}" stroke="#e2e8f0"/>`);
    out.push(`<path d="M${dx + (east ? 10 : -10)} ${y(dz)} h${east ? 26 : -26}" class="sx-beam"/>`);
    callouts.push({ y: y(dz), x: dx + 4, text: 'Microwave dish', sub: ctx.hub ? `→ ${ctx.hub.name} · ${ctx.hub.km.toFixed(0)} km` : 'to the nearest hub' });
  } else if (s.backhaul === 0) {
    out.push(`<path d="M${cx + 20} ${GY + 5} H${W - 6}" class="sx-fiber"/>`);
    callouts.push({ y: GY + 5, x: cx + 34, text: 'Fibre backhaul', sub: ctx.hub ? `buried · to ${ctx.hub.name}` : 'buried' });
  }

  // cabinets per operator (+ VSAT and power at ground level)
  const cabY = s.struct === 2 ? y(roofHeight(H)) : GY;
  const cabX0 = s.struct === 2 ? cx - 7 * Math.min(kx, 6.5) + 30 : cx + Math.max(halfAt(0), 10) + 12;
  s.ops.forEach((o, j) => {
    const x = cabX0 + j * 15;
    out.push(`<rect x="${x}" y="${cabY - 17}" width="12" height="17" rx="1.5" fill="${rgb(o.op.color)}" stroke="#0b1020" stroke-width=".7"/><text x="${x + 6}" y="${cabY - 6}" class="sx-cab" text-anchor="middle">${o.op.short}</text>`);
  });
  callouts.push({ y: cabY - 10, x: cabX0 + s.ops.length * 15, text: `${s.ops.length} cabinet${s.ops.length > 1 ? 's' : ''}`, sub: s.ops.map((o) => o.op.short).join(' · ') + ' equipment' });
  let gx = cabX0 + s.ops.length * 15 + 6;
  if (s.backhaul === 2) {
    out.push(`<path d="M${gx} ${GY} l5 -9" stroke="#94a3b8"/><ellipse cx="${gx + 8}" cy="${GY - 14}" rx="8" ry="4" transform="rotate(-38 ${gx + 8} ${GY - 14})" fill="#e2e8f0" stroke="#94a3b8"/>`);
    callouts.push({ y: GY - 14, x: gx + 14, text: 'VSAT dish', sub: 'satellite backhaul' });
    gx += 22;
  }
  if (ctx.power.key === 'hybrid') {
    out.push(`<path d="M${gx} ${GY} l4 -10 h18 l-4 10 Z" fill="#1d4ed8" stroke="#93c5fd" stroke-width=".7"/><rect x="${gx + 24}" y="${GY - 10}" width="12" height="10" fill="#d4b13c"/>`);
  } else if (ctx.power.key === 'genset') {
    out.push(`<rect x="${gx}" y="${GY - 10}" width="14" height="10" fill="#d4b13c"/>`);
  } else {
    out.push(`<rect x="${gx}" y="${GY - 9}" width="9" height="9" rx="1" fill="#334155" stroke="#64748b"/><path d="M${gx + 3} ${GY - 6} l3 0 -2 3 3 0" stroke="#fbbf24" stroke-width="1" fill="none"/>`);
  }
  callouts.push({ y: GY - 5, x: gx + 16, text: ctx.power.label, sub: 'power (simulated)' });

  // callouts on the right, spaced so they never overlap
  const GAP = 31;
  const cs = callouts.sort((a, b) => a.y - b.y);
  let last = -Infinity;
  for (const c of cs) { c.ly = Math.max(c.y, last + GAP); last = c.ly; }
  const over = last - (GY + 14);
  if (over > 0) for (const c of cs) c.ly -= over;
  for (let i = cs.length - 2; i >= 0; i--) if (cs[i].ly > cs[i + 1].ly - GAP) cs[i].ly = cs[i + 1].ly - GAP;
  const shift = Math.min(0, cs[0]?.ly - 12);
  if (shift < 0) for (const c of cs) c.ly -= shift;
  const tx = 226;
  for (const c of cs) {
    out.push(`<path d="M${c.x} ${c.y} L${tx - 8} ${c.ly} H${tx - 3}" class="sx-lead"/><circle cx="${c.x}" cy="${c.y}" r="1.6" fill="#7dd3fc"/>`);
    out.push(`<text x="${tx}" y="${c.ly - 1}" class="sx-lbl">${esc(c.text)}</text>`);
    if (c.sub) out.push(`<text x="${tx}" y="${c.ly + 11.5}" class="sx-sub">${esc(c.sub)}</text>`);
  }

  return `<svg viewBox="0 0 ${W} ${GY + 32}" class="schem-svg" role="img" aria-label="Elevation drawing of ${esc(s.id)}">
    <defs><linearGradient id="sxSteel" x1="0" x2="1"><stop offset="0" stop-color="#64748b"/><stop offset=".45" stop-color="#cbd5e1"/><stop offset="1" stop-color="#64748b"/></linearGradient></defs>
    ${out.join('')}
  </svg>`;
}

/** Compass rose of the sector azimuths. */
export function sectorRose(s) {
  const c = 60, R = 46;
  const parts = [`<circle cx="${c}" cy="${c}" r="${R + 6}" class="rose-ring"/>`, `<circle cx="${c}" cy="${c}" r="${R / 2}" class="rose-ring" stroke-dasharray="2 3"/>`];
  for (const [a, l] of [[0, 'N'], [90, 'E'], [180, 'S'], [270, 'W']]) {
    const r = (a * Math.PI) / 180;
    parts.push(`<text x="${c + Math.sin(r) * (R + 14)}" y="${c - Math.cos(r) * (R + 14) + 3.5}" class="rose-l" text-anchor="middle">${l}</text>`);
  }
  for (let k = 0; k < s.sectors; k++) {
    const az = (s.az0 + (k * 360) / s.sectors) % 360;
    const op = s.ops[k % s.ops.length]?.op;
    const col = rgb(op?.color || [200, 200, 200]);
    const a0 = ((az - 32) * Math.PI) / 180, a1 = ((az + 32) * Math.PI) / 180;
    parts.push(`<path d="M${c} ${c} L${c + Math.sin(a0) * R} ${c - Math.cos(a0) * R} A${R} ${R} 0 0 1 ${c + Math.sin(a1) * R} ${c - Math.cos(a1) * R} Z" fill="${col}" fill-opacity=".28" stroke="${col}" stroke-width="1"/>`);
    const r = (az * Math.PI) / 180;
    parts.push(`<text x="${c + Math.sin(r) * (R * 0.66)}" y="${c - Math.cos(r) * (R * 0.66) + 3}" class="rose-v" text-anchor="middle">${Math.round(az)}°</text>`);
  }
  parts.push(`<circle cx="${c}" cy="${c}" r="3" fill="#fff"/>`);
  return `<svg viewBox="0 0 120 120" class="rose-svg" role="img" aria-label="Sector azimuths">${parts.join('')}</svg>`;
}

/* ------------------------------------------------------------------ data centre (illustrative) */
const ISO = { cx: 178, cy: 150, k: 2.15 };
const iso = (x, y, z) => [ISO.cx + (x - y) * 0.866 * ISO.k, ISO.cy + (x + y) * 0.5 * ISO.k - z * ISO.k];
function isoBox(x, y, z, w, d, h, [top, left, right], extra = '') {
  const P = (a, b, c) => iso(a, b, c).map((v) => v.toFixed(1)).join(',');
  const t = [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)];
  const l = [P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)];
  const r = [P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)];
  return `<polygon points="${l.join(' ')}" fill="${left}" ${extra}/><polygon points="${r.join(' ')}" fill="${right}" ${extra}/><polygon points="${t.join(' ')}" fill="${top}" ${extra}/>`;
}

/** Generic data-centre cut-away with the systems every facility has. Not a real floor plan. */
export function dcSVG(d) {
  const accent = d.status === 'operational' ? '#fbbf24' : d.status === 'under_construction' ? '#fda4af' : '#a78bfa';
  const ghost = d.status === 'planned' || d.status === 'announced';
  const o = [];
  o.push(isoBox(-40, -30, -0.5, 96, 70, 0.5, ['#121a2c', '#0d1322', '#0f1728']));
  // generators + transformers (front)
  for (let i = 0; i < 5; i++) o.push(isoBox(-30 + i * 11, 30, 0, 8, 5, 4, ['#e2c14d', '#a88b2c', '#c4a23a']));
  for (let i = 0; i < 3; i++) o.push(isoBox(-38, -24 + i * 9, 0, 5, 6, 5, ['#9aa4a0', '#66706c', '#7f8985']));
  // data hall
  const hallH = d.status === 'under_construction' ? 7 : 14;
  o.push(isoBox(-30, -22, 0, 62, 44, hallH, ['#3b465e', '#cfd6e4', '#aab4c8'], ghost ? 'opacity=".35"' : ''));
  // light strip
  if (!ghost) o.push(`<polyline points="${[iso(-30, 22, hallH - 2), iso(32, 22, hallH - 2), iso(32, -22, hallH - 2)].map((p) => p.join(',')).join(' ')}" stroke="${accent}" stroke-width="2" fill="none" opacity=".9"/>`);
  // chillers on the roof
  if (d.status === 'operational') for (let i = 0; i < 5; i++) for (let j = 0; j < 2; j++) o.push(isoBox(-24 + i * 11.5, -14 + j * 17, hallH, 8, 9, 2.6, ['#7d8794', '#596270', '#6b7482']));
  // NOC / office
  o.push(isoBox(34, -12, 0, 14, 24, 18, ['#36507e', '#2c5ea8', '#3b74c4'], ghost ? 'opacity=".35"' : ''));
  if (d.status === 'under_construction') {
    const b = iso(10, -26, 0), t = iso(10, -26, 46), j0 = iso(10, -50, 46), j1 = iso(10, 6, 46);
    o.push(`<line x1="${b[0]}" y1="${b[1]}" x2="${t[0]}" y2="${t[1]}" stroke="#facc15" stroke-width="2.4"/><line x1="${j0[0]}" y1="${j0[1]}" x2="${j1[0]}" y2="${j1[1]}" stroke="#facc15" stroke-width="2"/>`);
  }
  const lab = (p, tx, ty, text, anchor = 'start') => {
    const [x, y] = p;
    return `<path d="M${x.toFixed(1)} ${y.toFixed(1)} L${tx} ${ty}" class="sx-lead"/><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="1.6" fill="#7dd3fc"/><text x="${tx + (anchor === 'end' ? -3 : 3)}" y="${ty + 3}" class="sx-lbl" text-anchor="${anchor}">${text}</text>`;
  };
  o.push(lab(iso(0, -22, hallH * 0.6), 30, 20, 'Data halls (white space)'));
  if (d.status === 'operational') o.push(lab(iso(-2, -14, hallH + 2.6), 120, 12, 'Chillers / heat rejection'));
  o.push(lab(iso(41, -12, 14), 270, 30, 'NOC &amp; offices'));
  o.push(lab(iso(-8, 35, 4), 26, 258, 'Diesel generators'));
  o.push(lab(iso(-35, -20, 5), 30, 80, 'Substation / UPS'));
  o.push(lab(iso(48, 10, 0), 352, 262, 'Meet-me room &amp; fibre entry', 'end'));
  return `<svg viewBox="0 0 360 280" class="schem-svg" role="img" aria-label="Illustrative data-centre layout">${o.join('')}</svg>`;
}
