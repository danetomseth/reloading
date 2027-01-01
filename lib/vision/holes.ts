// Finding bullet holes: dark, roughly round blobs about one caliber across.
// Grid lines are removed first (a closing narrower than a hole), darkness is
// measured against the local paper brightness, and blobs are kept by size and
// shape. Touching holes are split by fitting the known number of shots as
// equal circles to the blob.
import { Plane, boxBlur, closing, dilate, downsampleMax, oddSize } from './core';

export type Pt = { x: number; y: number };
export type Blob = {
  area: number; cx: number; cy: number;
  x0: number; y0: number; x1: number; y1: number;
  dark: number;     // mean darkness, 0–255
  elong: number;    // major / minor axis
  fill: number;     // area / bounding box
  solid: number;    // area / convex hull
  edge: boolean;    // touches the image border
  px: Int32Array;   // pixel indices, y·w + x
};

export const LO = 56;   // darkness to grow a hole region (≈ 22% darker than paper)
export const HI = 97;   // darkness a hole must reach somewhere (≈ 38%)

// Darkness relative to the surrounding paper, 0–255, with grid lines removed.
export function darkMap(nv: Plane, pxPerIn: number): Plane {
  const kLine = oddSize(Math.min(17, Math.max(3, 0.07 * pxPerIn)));
  const closed = closing(nv, kLine);
  // paper brightness: a wide maximum, smoothed. It changes slowly, so it is
  // worked out on a small copy and interpolated back up.
  const kBg = Math.min(301, Math.max(15, 1.1 * pxPerIn));
  const f = Math.max(1, Math.floor(kBg / 10));
  const bg = boxBlur(dilate(downsampleMax(closed, f), oddSize(kBg / f)), oddSize(kBg / 2 / f));
  const { w, h } = nv, sw = bg.w, sh = bg.h, B = bg.d;
  // each small row stretched to full width
  const rows = new Float32Array(sh * w);
  for (let j = 0; j < sh; j++) {
    for (let x = 0; x < w; x++) {
      const s = Math.min(sw - 1, Math.max(0, (x + 0.5) / f - 0.5)), x0 = s | 0, x1 = Math.min(sw - 1, x0 + 1);
      rows[j * w + x] = B[j * sw + x0] + (B[j * sw + x1] - B[j * sw + x0]) * (s - x0);
    }
  }
  const out = new Uint8Array(w * h), c = closed.d;
  for (let y = 0; y < h; y++) {
    const s = Math.min(sh - 1, Math.max(0, (y + 0.5) / f - 0.5)), y0 = s | 0, fy = s - y0;
    const r0 = y0 * w, r1 = Math.min(sh - 1, y0 + 1) * w, o = y * w;
    for (let x = 0; x < w; x++) {
      const a = rows[r0 + x];
      let p = a + (rows[r1 + x] - a) * fy;
      if (p < 30) p = 30;
      const v = c[o + x];
      out[o + x] = v >= p ? 0 : (((p - v) * 255) / p) | 0;
    }
  }
  return { w, h, d: out };
}

function hullArea(pts: number[]): number {
  // pts: flat [x, y, ...] corner points; monotone chain
  const n = pts.length / 2;
  const idx = Array.from({ length: n }, (_, i) => i).sort((a, b) => pts[2 * a] - pts[2 * b] || pts[2 * a + 1] - pts[2 * b + 1]);
  const cross = (o: number, a: number, b: number) =>
    (pts[2 * a] - pts[2 * o]) * (pts[2 * b + 1] - pts[2 * o + 1]) - (pts[2 * a + 1] - pts[2 * o + 1]) * (pts[2 * b] - pts[2 * o]);
  const lower: number[] = [], upper: number[] = [];
  for (const i of idx) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], i) <= 0) lower.pop();
    lower.push(i);
  }
  for (let j = idx.length - 1; j >= 0; j--) {
    const i = idx[j];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], i) <= 0) upper.pop();
    upper.push(i);
  }
  const hull = lower.slice(0, -1).concat(upper.slice(0, -1));
  let a = 0;
  for (let k = 0; k < hull.length; k++) {
    const i = hull[k], j = hull[(k + 1) % hull.length];
    a += pts[2 * i] * pts[2 * j + 1] - pts[2 * j] * pts[2 * i + 1];
  }
  return Math.abs(a) / 2;
}

// Connected dark regions (8-connected) with hysteresis.
export function findBlobs(rel: Plane, minArea: number, maxArea: number): Blob[] {
  const { w, h, d } = rel;
  let fg = 0;
  for (let i = 0; i < d.length; i++) if (d[i] >= LO) fg++;
  if (fg === 0) return [];
  const lab = new Int32Array(w * h);
  const parent = new Int32Array(fg + 2);
  const find = (x: number) => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const union = (a: number, b: number) => {
    a = find(a); b = find(b);
    if (a !== b) { if (a < b) parent[b] = a; else parent[a] = b; }
  };
  let next = 1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      const i = row + x;
      if (d[i] < LO) continue;
      const a = x > 0 ? lab[i - 1] : 0;
      const b = y > 0 && x > 0 ? lab[i - w - 1] : 0;
      const c = y > 0 ? lab[i - w] : 0;
      const e = y > 0 && x < w - 1 ? lab[i - w + 1] : 0;
      let l = a;
      if (b && (!l || b < l)) l = b;
      if (c && (!l || c < l)) l = c;
      if (e && (!l || e < l)) l = e;
      if (!l) { parent[next] = next; lab[i] = next++; continue; }
      lab[i] = l;
      if (a && a !== l) union(l, a);
      if (b && b !== l) union(l, b);
      if (c && c !== l) union(l, c);
      if (e && e !== l) union(l, e);
    }
  }
  const area = new Float64Array(next), sx = new Float64Array(next), sy = new Float64Array(next);
  const sxx = new Float64Array(next), syy = new Float64Array(next), sxy = new Float64Array(next);
  const x0 = new Int32Array(next).fill(w), y0 = new Int32Array(next).fill(h), x1 = new Int32Array(next).fill(-1), y1 = new Int32Array(next).fill(-1);
  const sd = new Float64Array(next), md = new Uint8Array(next);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!lab[i]) continue;
      const r = find(lab[i]);
      lab[i] = r;
      area[r]++; sx[r] += x; sy[r] += y; sxx[r] += x * x; syy[r] += y * y; sxy[r] += x * y;
      if (x < x0[r]) x0[r] = x; if (x > x1[r]) x1[r] = x;
      if (y < y0[r]) y0[r] = y; if (y > y1[r]) y1[r] = y;
      sd[r] += d[i]; if (d[i] > md[r]) md[r] = d[i];
    }
  }
  const keep = new Int32Array(next).fill(-1);
  const blobs: Blob[] = [];
  const counts: number[] = [];
  for (let r = 1; r < next; r++) {
    if (area[r] < minArea || area[r] > maxArea || md[r] < HI) continue;
    keep[r] = blobs.length;
    const A = area[r], cx = sx[r] / A, cy = sy[r] / A;
    const cxx = sxx[r] / A - cx * cx, cyy = syy[r] / A - cy * cy, cxy = sxy[r] / A - cx * cy;
    const tr = (cxx + cyy) / 2, det = Math.sqrt(Math.max(0, ((cxx - cyy) / 2) ** 2 + cxy * cxy));
    const l1 = tr + det, l2 = Math.max(0.25, tr - det);
    blobs.push({
      area: A, cx, cy, x0: x0[r], y0: y0[r], x1: x1[r], y1: y1[r],
      dark: sd[r] / A, elong: Math.sqrt(l1 / l2), fill: A / ((x1[r] - x0[r] + 1) * (y1[r] - y0[r] + 1)),
      solid: 1, edge: x0[r] === 0 || y0[r] === 0 || x1[r] === w - 1 || y1[r] === h - 1,
      px: new Int32Array(A),
    });
    counts.push(0);
  }
  for (let i = 0; i < lab.length; i++) {
    const r = lab[i];
    if (!r || keep[r] < 0) continue;
    const b = keep[r];
    blobs[b].px[counts[b]++] = i;
  }
  // solidity from row extremes (pixel corners)
  for (const b of blobs) {
    const rows = new Map<number, [number, number]>();
    for (let k = 0; k < b.px.length; k++) {
      const y = (b.px[k] / w) | 0, x = b.px[k] - y * w;
      const e = rows.get(y);
      if (!e) rows.set(y, [x, x]); else { if (x < e[0]) e[0] = x; if (x > e[1]) e[1] = x; }
    }
    const pts: number[] = [];
    rows.forEach(([a, c], y) => { pts.push(a, y, a, y + 1, c + 1, y, c + 1, y + 1); });
    const ha = hullArea(pts);
    b.solid = ha > 0 ? Math.min(1, b.area / ha) : 1;
  }
  return blobs;
}

export type Candidates = { blobs: Blob[]; a1: number; r: number };

// Blobs that could be one or several holes of the given diameter.
export function holeCandidates(rel: Plane, pxPerIn: number, holeDiaIn: number, shots: number): Candidates {
  const dPx = holeDiaIn * pxPerIn;
  const a1 = (Math.PI * dPx * dPx) / 4;
  const all = findBlobs(rel, 0.22 * a1, (shots + 2) * a1 * 1.3);
  const blobs = all.filter(b => {
    if (b.edge) return false;
    const m = b.area / a1;
    if (Math.min(b.x1 - b.x0, b.y1 - b.y0) + 1 < 0.35 * dPx) return false;
    if (m < 0.45) return false;
    if (m <= 1.7) return b.elong <= 2.4 && b.fill >= 0.45 && b.solid >= 0.7;
    // large, very convex and smooth: a printed aiming mark, not a ragged hole
    if (m > 2.6 && b.solid > 0.96 && b.elong < 1.6) return false;
    return b.elong <= 5 && b.fill >= 0.3 && b.solid >= 0.55;
  });
  // calibrate the visible hole size from clean single holes
  const singles = blobs.filter(b => b.area >= 0.45 * a1 && b.area <= 1.6 * a1 && b.elong < 1.6 && b.solid > 0.85)
    .map(b => b.area).sort((x, y) => x - y);
  const aHole = singles.length ? singles[singles.length >> 1] : a1 * 0.94;
  return { blobs, a1: aHole, r: Math.sqrt(aHole / Math.PI) };
}

// Groups of blobs separated by more than `gapPx` (edge to edge).
export function clusterBlobs(blobs: Blob[], gapPx: number): number[][] {
  const n = blobs.length;
  const par = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => (par[x] === x ? x : (par[x] = find(par[x])));
  const rad = blobs.map(b => Math.sqrt(b.area / Math.PI));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const g = Math.hypot(blobs[i].cx - blobs[j].cx, blobs[i].cy - blobs[j].cy) - rad[i] - rad[j];
    if (g <= gapPx) par[find(i)] = find(j);
  }
  const map = new Map<number, number[]>();
  for (let i = 0; i < n; i++) {
    const r = find(i);
    if (!map.has(r)) map.set(r, []);
    map.get(r)!.push(i);
  }
  return [...map.values()];
}

// Fit m equal circles of radius r to a blob: farthest-point seeds, k-means,
// then pattern search maximising overlap (intersection over union).
export type Fit = { pts: Pt[]; iou: number };

export function fitCircles(b: Blob, m: number, r: number, w: number): Fit {
  if (m <= 0) return { pts: [], iou: 0 };
  const pad = Math.ceil(r) + 3;
  const bx0 = b.x0 - pad, by0 = b.y0 - pad;
  const bw = b.x1 - b.x0 + 1 + 2 * pad, bh = b.y1 - b.y0 + 1 + 2 * pad;
  const mask = new Uint8Array(bw * bh);
  const xs = new Float64Array(b.px.length), ys = new Float64Array(b.px.length);
  for (let k = 0; k < b.px.length; k++) {
    const y = (b.px[k] / w) | 0, x = b.px[k] - y * w;
    xs[k] = x - bx0; ys[k] = y - by0;
    mask[(y - by0) * bw + (x - bx0)] = 1;
  }
  const M = b.px.length;
  // seeds
  const cx: number[] = [], cy: number[] = [];
  let far = 0, fd = -1;
  const gx = b.cx - bx0, gy = b.cy - by0;
  for (let k = 0; k < M; k++) { const dd = (xs[k] - gx) ** 2 + (ys[k] - gy) ** 2; if (dd > fd) { fd = dd; far = k; } }
  cx.push(xs[far]); cy.push(ys[far]);
  const mind = new Float64Array(M).fill(Infinity);
  while (cx.length < m) {
    const j = cx.length - 1;
    let pick = 0, pd = -1;
    for (let k = 0; k < M; k++) {
      const dd = (xs[k] - cx[j]) ** 2 + (ys[k] - cy[j]) ** 2;
      if (dd < mind[k]) mind[k] = dd;
      if (mind[k] > pd) { pd = mind[k]; pick = k; }
    }
    cx.push(xs[pick]); cy.push(ys[pick]);
  }
  // k-means
  const lab = new Int32Array(M);
  for (let it = 0; it < 10; it++) {
    for (let k = 0; k < M; k++) {
      let bj = 0, bd = Infinity;
      for (let j = 0; j < m; j++) { const dd = (xs[k] - cx[j]) ** 2 + (ys[k] - cy[j]) ** 2; if (dd < bd) { bd = dd; bj = j; } }
      lab[k] = bj;
    }
    const sx = new Float64Array(m), sy = new Float64Array(m), sc = new Float64Array(m);
    for (let k = 0; k < M; k++) { sx[lab[k]] += xs[k]; sy[lab[k]] += ys[k]; sc[lab[k]]++; }
    for (let j = 0; j < m; j++) if (sc[j] > 0) { cx[j] = sx[j] / sc[j]; cy[j] = sy[j] / sc[j]; }
  }
  // coverage and incremental IoU search
  const r2 = r * r;
  const cov = new Uint8Array(bw * bh);
  let U = 0, I = 0;
  const stamp = (x: number, y: number, s: number) => {
    const xa = Math.max(0, Math.floor(x - r)), xb = Math.min(bw - 1, Math.ceil(x + r));
    const ya = Math.max(0, Math.floor(y - r)), yb = Math.min(bh - 1, Math.ceil(y + r));
    for (let yy = ya; yy <= yb; yy++) for (let xx = xa; xx <= xb; xx++) {
      if ((xx - x) ** 2 + (yy - y) ** 2 > r2) continue;
      const i = yy * bw + xx;
      if (s > 0) { if (cov[i] === 0) { U++; if (mask[i]) I++; } cov[i]++; }
      else { cov[i]--; if (cov[i] === 0) { U--; if (mask[i]) I--; } }
    }
  };
  for (let j = 0; j < m; j++) stamp(cx[j], cy[j], 1);
  const moveGain = (ox: number, oy: number, nx: number, ny: number): [number, number] => {
    let dU = 0, dI = 0;
    const xa = Math.max(0, Math.floor(Math.min(ox, nx) - r)), xb = Math.min(bw - 1, Math.ceil(Math.max(ox, nx) + r));
    const ya = Math.max(0, Math.floor(Math.min(oy, ny) - r)), yb = Math.min(bh - 1, Math.ceil(Math.max(oy, ny) + r));
    for (let yy = ya; yy <= yb; yy++) for (let xx = xa; xx <= xb; xx++) {
      const inO = (xx - ox) ** 2 + (yy - oy) ** 2 <= r2, inN = (xx - nx) ** 2 + (yy - ny) ** 2 <= r2;
      if (inO === inN) continue;
      const i = yy * bw + xx;
      if (inO) { if (cov[i] === 1) { dU--; if (mask[i]) dI--; } }
      else if (cov[i] === 0) { dU++; if (mask[i]) dI++; }
    }
    return [dU, dI];
  };
  const iou = (u: number, i: number) => i / (u + M - i);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.707, 0.707], [-0.707, 0.707], [0.707, -0.707], [-0.707, -0.707]];
  for (let step = r / 2; step >= 0.25; step /= 2) {
    for (let pass = 0; pass < 8; pass++) {
      let moved = false;
      for (let j = 0; j < m; j++) {
        // tiny pull toward the blob centre breaks ties when shots stack in one hole
        const pull = (x: number, y: number) => 0.003 * ((x - gx) ** 2 + (y - gy) ** 2) / r2;
        let best = iou(U, I) - pull(cx[j], cy[j]), bx = cx[j], by = cy[j];
        for (const [dx, dy] of dirs) {
          const nx = cx[j] + dx * step, ny = cy[j] + dy * step;
          const [dU, dI] = moveGain(cx[j], cy[j], nx, ny);
          const v = iou(U + dU, I + dI) - pull(nx, ny);
          if (v > best + 1e-9) { best = v; bx = nx; by = ny; }
        }
        if (bx !== cx[j] || by !== cy[j]) {
          stamp(cx[j], cy[j], -1);
          cx[j] = bx; cy[j] = by;
          stamp(cx[j], cy[j], 1);
          moved = true;
        }
      }
      if (!moved) break;
    }
  }
  const pts = cx.map((x, j) => ({ x: x + bx0, y: cy[j] + by0 }));
  // a single clean hole: its centroid beats any fitted circle
  if (m === 1) pts[0] = { x: b.cx, y: b.cy };
  return { pts, iou: iou(U, I) };
}

const ragged = (b: Blob, a1: number) => b.area >= 1.25 * a1 || b.solid < 0.9;

// Place exactly `shots` holes when the blobs allow it. Each blob gets one hole
// per hole-sized share of its area; extra shots go only to ragged blobs (where
// stacked shots hide), choosing the blob whose fit improves most. Clean round
// singles never get a second shot: if nothing ragged is left, the count stays
// short and the screen asks for a tap instead of guessing.
export function placeHoles(blobs: Blob[], a1: number, r: number, w: number, shots: number): { pts: Pt[]; split: boolean } {
  if (!blobs.length) return { pts: [], split: false };
  const m = blobs.map(b => Math.max(1, Math.round(b.area / a1)));
  const cache = new Map<string, Fit>();
  const fit = (i: number, k: number) => {
    const key = `${i}:${k}`;
    if (!cache.has(key)) cache.set(key, fitCircles(blobs[i], k, r, w));
    return cache.get(key)!;
  };
  let total = m.reduce((s, v) => s + v, 0);
  while (total < shots) {
    let best = -1, gain = -Infinity;
    for (let i = 0; i < blobs.length; i++) {
      if (!ragged(blobs[i], a1)) continue;
      const g = fit(i, m[i] + 1).iou - fit(i, m[i]).iou;
      if (g > gain) { gain = g; best = i; }
    }
    // no visible evidence of another hole: leave the count short and ask
    if (best < 0 || gain < 0.005) break;
    m[best]++; total++;
  }
  while (total > shots) {
    let pick = -1;
    for (let i = 0; i < blobs.length; i++) {
      if (m[i] <= 1) continue;
      const loss = fit(i, m[i]).iou - fit(i, m[i] - 1).iou;
      if (pick < 0 || loss < fit(pick, m[pick]).iou - fit(pick, m[pick] - 1).iou) pick = i;
    }
    if (pick < 0) {
      const score = (b: Blob) => (b.dark * b.solid) / Math.max(1, b.elong);
      for (let i = 0; i < blobs.length; i++) if (m[i] > 0 && (pick < 0 || score(blobs[i]) < score(blobs[pick]))) pick = i;
      if (pick < 0) break;
    }
    m[pick]--; total--;
  }
  const pts = blobs.flatMap((_, i) => (m[i] > 0 ? fit(i, m[i]).pts : []));
  return { pts, split: m.some(v => v > 1) };
}

// Refine a tap to the dark-weighted centre within one hole radius.
export function snapToHole(rel: Plane, x: number, y: number, r: number): Pt {
  let px = x, py = y;
  for (let it = 0; it < 3; it++) {
    const R = r * 1.2, R2 = R * R;
    let sw = 0, sx = 0, sy = 0;
    for (let yy = Math.max(0, Math.floor(py - R)); yy <= Math.min(rel.h - 1, Math.ceil(py + R)); yy++) {
      for (let xx = Math.max(0, Math.floor(px - R)); xx <= Math.min(rel.w - 1, Math.ceil(px + R)); xx++) {
        if ((xx - px) ** 2 + (yy - py) ** 2 > R2) continue;
        const v = rel.d[yy * rel.w + xx];
        if (v < LO) continue;
        sw += v; sx += v * xx; sy += v * yy;
      }
    }
    if (sw <= 0) break;
    const nx = sx / sw, ny = sy / sw;
    if (Math.hypot(nx - x, ny - y) > r * 1.5) break;
    px = nx; py = ny;
  }
  return { x: px, y: py };
}
