// Finding the 1" grid in a target photo.
//
// 1. Thin dark lines are isolated with a black top-hat.
// 2. Edge directions on that image give the two line-family angles (they
//    needn't be exactly 90° apart, so a tilted photo still works).
// 3. Projecting the line image across each family gives a periodic profile;
//    its autocorrelation gives the spacing, i.e. pixels per inch.
// 4. Each line is then followed and fitted on its own, and a homography is
//    fitted to all of them: the exact mapping between a flat target and a
//    camera photo, so perspective from a tilted phone is corrected.
import { Plane, closing, downsample, erode, topHat } from './core';

export type Coarse = { phiX: number; phiY: number; pX: number; pY: number; score: number };

const TAU = Math.PI;

// ── orientation ─────────────────────────────────────────────────────────────
function orientations(T: Plane, mask: Uint8Array | null): { a: number; b: number; ratio: number } | null {
  const { w, h, d } = T;
  const NB = 360;
  const hist = new Float64Array(NB);
  for (let y = 1; y < h - 1; y++) {
    let i = y * w + 1;
    for (let x = 1; x < w - 1; x++, i++) {
      if (mask && !mask[i]) continue;
      const p00 = d[i - w - 1], p01 = d[i - w], p02 = d[i - w + 1];
      const p10 = d[i - 1], p12 = d[i + 1];
      const p20 = d[i + w - 1], p21 = d[i + w], p22 = d[i + w + 1];
      const gx = (p02 + 2 * p12 + p22) - (p00 + 2 * p10 + p20);
      const gy = (p20 + 2 * p21 + p22) - (p00 + 2 * p01 + p02);
      const m2 = gx * gx + gy * gy;
      if (m2 < 900) continue;
      let ang = Math.atan2(gy, gx);
      if (ang < 0) ang += TAU;
      const fb = (ang / TAU) * NB;
      const b0 = Math.floor(fb), fr = fb - b0;
      const wgt = Math.sqrt(m2);
      hist[b0 % NB] += wgt * (1 - fr);
      hist[(b0 + 1) % NB] += wgt * fr;
    }
  }
  // circular gaussian smoothing, σ = 2 bins (1°)
  const sm = new Float64Array(NB);
  const ker = [0.054, 0.242, 0.399, 0.242, 0.054];
  for (let i = 0; i < NB; i++) {
    let s = 0;
    for (let j = -2; j <= 2; j++) s += hist[(i + j + NB) % NB] * ker[j + 2];
    sm[i] = s;
  }
  let p1 = 0;
  for (let i = 1; i < NB; i++) if (sm[i] > sm[p1]) p1 = i;
  if (sm[p1] <= 0) return null;
  // the other family: within ±25° of perpendicular
  let p2 = -1;
  for (let j = -50; j <= 50; j++) {
    const i = (p1 + 180 + j + NB) % NB;
    if (p2 < 0 || sm[i] > sm[p2]) p2 = i;
  }
  const refine = (i: number) => {
    const l = sm[(i - 1 + NB) % NB], c = sm[i], r = sm[(i + 1) % NB];
    const den = l - 2 * c + r;
    const off = den < 0 ? 0.5 * (l - r) / den : 0;
    return (((i + off) / NB) * TAU + TAU) % TAU;
  };
  return { a: refine(p1), b: refine(p2), ratio: sm[p2] / sm[p1] };
}

// x family: normal points right (cos > 0); y family: normal points up (sin < 0)
function orient(a: number, b: number): { phiX: number; phiY: number } {
  const xFirst = Math.abs(Math.cos(a)) >= Math.abs(Math.cos(b));
  let phiX = xFirst ? a : b, phiY = xFirst ? b : a;
  if (Math.cos(phiX) < 0) phiX -= Math.PI;
  if (Math.sin(phiY) > 0) phiY -= Math.PI;
  return { phiX, phiY };
}

// ── profiles and spacing ────────────────────────────────────────────────────
function meanProfile(T: Plane, phi: number, binPx: number, mask: Uint8Array | null): { p: Float64Array; cnt: Float64Array } {
  const c = Math.cos(phi), s = Math.sin(phi);
  const corners = [0, (T.w - 1) * c, (T.h - 1) * s, (T.w - 1) * c + (T.h - 1) * s];
  const tmin = Math.min(...corners), tmax = Math.max(...corners);
  const nb = Math.ceil((tmax - tmin) / binPx) + 2;
  const sum = new Float64Array(nb), cnt = new Float64Array(nb);
  const inv = 1 / binPx, dt = c * inv;
  for (let y = 0; y < T.h; y++) {
    let t = (y * s - tmin) * inv;
    const o = y * T.w;
    for (let x = 0; x < T.w; x++, t += dt) {
      if (mask && !mask[o + x]) continue;
      const b = t | 0;
      sum[b] += T.d[o + x];
      cnt[b]++;
    }
  }
  for (let b = 0; b < nb; b++) sum[b] = cnt[b] > 0 ? sum[b] / cnt[b] : 0;
  return { p: sum, cnt };
}

// normalised autocorrelation of a profile over the bins well covered by paper
function autocorr(p: Float64Array, cnt: Float64Array, maxLag: number): Float64Array | null {
  let cmax = 0;
  for (let i = 0; i < cnt.length; i++) if (cnt[i] > cmax) cmax = cnt[i];
  let b0 = 0, b1 = p.length - 1;
  while (b0 < b1 && cnt[b0] < 0.3 * cmax) b0++;
  while (b1 > b0 && cnt[b1] < 0.3 * cmax) b1--;
  const n = b1 - b0 + 1;
  if (n < 8) return null;
  let mean = 0;
  for (let i = b0; i <= b1; i++) mean += p[i];
  mean /= n;
  let v = 0;
  for (let i = b0; i <= b1; i++) v += (p[i] - mean) ** 2;
  v /= n;
  if (v <= 1e-9) return null;
  const r = new Float64Array(maxLag + 2);
  const top = Math.min(maxLag + 1, Math.floor(n / 2.5));
  for (let l = 1; l <= top; l++) {
    let s = 0;
    for (let i = b0; i + l <= b1; i++) s += (p[i] - mean) * (p[i + l] - mean);
    r[l] = s / ((n - l) * v);
  }
  return r;
}

// strongest repeat spacing (in bins); prefers the fundamental over multiples
function period(r: Float64Array, minLag: number, maxLag: number): { lag: number; score: number } | null {
  if (maxLag <= minLag + 4) return null;
  let best = minLag;
  for (let l = minLag; l <= maxLag; l++) if (r[l] > r[best]) best = l;
  if (!(r[best] > 0)) return null;
  // a multiple of the true spacing can win (e.g. heavier lines every 5");
  // take the smallest sub-multiple that is nearly as strong
  let pick = best;
  for (let m = 2; m <= 10; m++) {
    const c = best / m;
    if (c < minLag) break;
    let lb = Math.max(minLag, Math.round(c));
    for (let l = Math.max(minLag, Math.round(c) - 2); l <= Math.min(maxLag, Math.round(c) + 2); l++) if (r[l] > r[lb]) lb = l;
    if (r[lb] >= 0.7 * r[best] && r[lb] > 0.15) pick = lb;
  }
  const l = r[pick - 1], c = r[pick], rr = r[pick + 1];
  const den = l - 2 * c + rr;
  const off = den < 0 ? 0.5 * (l - rr) / den : 0;
  return { lag: pick + off, score: c };
}

// local maximum of r near `lag`
function peakNear(r: Float64Array, lag: number, frac: number): { lag: number; score: number } {
  const lo = Math.max(2, Math.floor(lag * (1 - frac))), hi = Math.min(r.length - 2, Math.ceil(lag * (1 + frac)));
  let b = Math.min(hi, Math.max(lo, Math.round(lag)));
  for (let l = lo; l <= hi; l++) if (r[l] > r[b]) b = l;
  const l0 = r[b - 1], c = r[b], r1 = r[b + 1];
  const den = l0 - 2 * c + r1;
  return { lag: b + (den < 0 ? 0.5 * (l0 - r1) / den : 0), score: c };
}

// The paper: the bright region once thin lines are filled in. Background
// (a table, a backer) is excluded so its texture can't pose as a grid.
function paperMask(ds: Plane): Uint8Array | null {
  const filled = closing(ds, 7);
  const hist = new Float64Array(256);
  for (let i = 0; i < filled.d.length; i++) hist[filled.d[i]]++;
  const N = filled.d.length;
  let sum = 0;
  for (let v = 0; v < 256; v++) sum += v * hist[v];
  let wB = 0, sB = 0, best = -1, thr = 0;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = N - wB; if (!wF) break;
    sB += t * hist[t];
    const mB = sB / wB, mF = (sum - sB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  let nB = 0, sBg = 0, nF = 0, sF = 0;
  for (let v = 0; v < 256; v++) { if (v <= thr) { nB += hist[v]; sBg += v * hist[v]; } else { nF += hist[v]; sF += v * hist[v]; } }
  if (!nB || !nF) return null;
  const mBg = sBg / nB, mFg = sF / nF;
  if (mFg - mBg < 45 || nF / N > 0.92 || nF / N < 0.12) return null;   // no clear paper/background split
  const m: Plane = { w: ds.w, h: ds.h, d: new Uint8Array(N) };
  for (let i = 0; i < N; i++) m.d[i] = filled.d[i] > thr ? 255 : 0;
  return erode(m, 5).d;
}

// Thin dark lines on a copy reduced by f (top-hat), with the paper mask.
// Shared by the spacing estimate and the line fit.
export type LineImage = { T: Plane; mask: Uint8Array | null; f: number; w: number; h: number };

export function lineImage(lo: Plane, f: number): LineImage {
  const ds = downsample(lo, Math.max(1, f));
  return { T: topHat(ds, 5), mask: paperMask(ds), f: Math.max(1, f), w: lo.w, h: lo.h };
}

// Whole-image estimate: angles and spacing (full-resolution pixels).
export function coarseGrid(li: LineImage): Coarse | null {
  const { T, mask, f } = li;
  const o = orientations(T, mask);
  if (!o || o.ratio < 0.15) return null;
  const { phiX, phiY } = orient(o.a, o.b);
  const bin = 0.5;
  const px = meanProfile(T, phiX, bin, mask), py = meanProfile(T, phiY, bin, mask);
  const minLag = 16;
  const maxLag = Math.floor(Math.max(T.w, T.h) / bin / 2.5);
  const rx = autocorr(px.p, px.cnt, maxLag), ry = autocorr(py.p, py.cnt, maxLag);
  if (!rx || !ry) return null;
  // the grid is square: both families must agree on the spacing
  const joint = new Float64Array(maxLag + 2);
  for (let l = 0; l < joint.length; l++) joint[l] = (rx[l] + ry[l]) / 2;
  const top = Math.min(maxLag, rx.length - 3, ry.length - 3);
  const j = period(joint, minLag, top);
  if (!j) return null;
  const ex = peakNear(rx, j.lag, 0.12), ey = peakNear(ry, j.lag, 0.12);
  return {
    phiX, phiY, pX: ex.lag * bin * f, pY: ey.lag * bin * f,
    score: Math.min(ex.score, ey.score),
  };
}

// ── precise fit: follow every line, then fit a homography ───────────────────
//
// Perspective makes each family's lines converge, so no single projection
// angle lines them all up. Each line is followed and fitted on its own,
// starting from the sharpest one and stepping an inch at a time. A homography
// (the exact model for a flat sheet seen by a camera) is then fitted to all
// of them, which maps any pixel to inches on the target.
export type LinePixels = { xs: Float32Array; ys: Float32Array; ws: Float32Array; n: number; unit: number };

// Line ink as weighted points in full-resolution pixels. Faint edge pixels
// are kept (with low weight) so a line's centre isn't pulled to a pixel.
export function linePixels(li: LineImage): LinePixels {
  const { T, mask, f } = li;
  const hist = new Uint32Array(256);
  let tot = 0;
  for (let i = 0; i < T.d.length; i++) if (!mask || mask[i]) { hist[T.d[i]]++; tot++; }
  let acc = 0, hi = 255;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= 0.995 * tot) { hi = v; break; } }
  const thr = Math.max(8, 0.15 * hi);
  let count = 0;
  for (let i = 0; i < T.d.length; i++) if (T.d[i] >= thr && (!mask || mask[i])) count++;
  const step = Math.max(1, Math.ceil(count / 90000));
  const n = Math.ceil(count / step);
  const xs = new Float32Array(n), ys = new Float32Array(n), ws = new Float32Array(n);
  const off = (f - 1) / 2;
  let j = 0, seen = 0;
  for (let y = 0; y < T.h; y++) {
    const o = y * T.w;
    for (let x = 0; x < T.w; x++) {
      const v = T.d[o + x];
      if (v < thr || (mask && !mask[o + x])) continue;
      if (seen++ % step !== 0) continue;
      xs[j] = x * f + off; ys[j] = y * f + off; ws[j] = v - thr * 0.5; j++;
    }
  }
  return { xs, ys, ws, n: j, unit: f };
}

// how sharply the ink piles up when projected across angle φ
function sharpness(lp: LinePixels, phi: number, stride: number, box: number[]): number {
  const c = Math.cos(phi) * 2, s = Math.sin(phi) * 2;     // 0.5 px bins
  const ts = [box[0] * c + box[1] * s, box[2] * c + box[1] * s, box[0] * c + box[3] * s, box[2] * c + box[3] * s];
  const tmin = Math.min(ts[0], ts[1], ts[2], ts[3]) - 1, tmax = Math.max(ts[0], ts[1], ts[2], ts[3]) + 1;
  const h = new Float64Array(Math.ceil(tmax - tmin) + 2);
  const { xs, ys, ws, n } = lp;
  for (let i = 0; i < n; i += stride) h[(xs[i] * c + ys[i] * s - tmin) | 0] += ws[i];
  let e = 0;
  for (let b = 0; b < h.length; b++) e += h[b] * h[b];
  return e;
}

function bestAngle(lp: LinePixels, phi0: number): number {
  const stride = Math.max(1, Math.ceil(lp.n / 20000));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < lp.n; i++) {
    const x = lp.xs[i], y = lp.ys[i];
    if (x < x0) x0 = x; if (x > x1) x1 = x;
    if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  const box = [x0, y0, x1, y1], deg = Math.PI / 180;
  let best = phi0, bestE = -1;
  for (let d = -2; d <= 2 + 1e-9; d += 0.5) {
    const e = sharpness(lp, phi0 + d * deg, stride, box);
    if (e > bestE) { bestE = e; best = phi0 + d * deg; }
  }
  const mid = best;
  for (let d = -0.4; d <= 0.4 + 1e-9; d += 0.1) {
    const e = sharpness(lp, mid + d * deg, stride, box);
    if (e > bestE) { bestE = e; best = mid + d * deg; }
  }
  return best;
}

// positions (t) of the strongest ink ridges across angle φ, strongest first
function ridges(lp: LinePixels, phi: number, p: number, count: number): number[] {
  const c = Math.cos(phi), s = Math.sin(phi);
  let tmin = Infinity, tmax = -Infinity;
  for (let i = 0; i < lp.n; i++) {
    const t = lp.xs[i] * c + lp.ys[i] * s;
    if (t < tmin) tmin = t;
    if (t > tmax) tmax = t;
  }
  const nb = Math.ceil(tmax - tmin) + 3;
  const raw = new Float64Array(nb), sm = new Float64Array(nb);
  for (let i = 0; i < lp.n; i++) raw[(lp.xs[i] * c + lp.ys[i] * s - tmin) | 0] += lp.ws[i];
  for (let b = 0; b < nb; b++) {
    let acc = 0;
    for (let j = -2; j <= 2; j++) { const q = b + j; if (q >= 0 && q < nb) acc += raw[q] * (3 - Math.abs(j)); }
    sm[b] = acc;
  }
  const out: number[] = [];
  const used = new Uint8Array(nb), sep = Math.max(2, Math.round(0.5 * p));
  for (let n = 0; n < count; n++) {
    let bi = -1;
    for (let b = 0; b < nb; b++) if (!used[b] && (bi < 0 || sm[b] > sm[bi])) bi = b;
    if (bi < 0 || !(sm[bi] > 0)) break;
    out.push(tmin + bi + 0.5);
    for (let b = Math.max(0, bi - sep); b <= Math.min(nb - 1, bi + sep); b++) used[b] = 1;
  }
  return out;
}

export type GridLine = {
  k: number;                // inch index within its family
  nx: number; ny: number;   // unit normal; the line is nx·x + ny·y = t
  t: number;
  s0: number; s1: number;   // extent along the line, s = −ny·x + nx·y
  w: number;                // supporting ink
  dens: number;             // ink per pixel of length
};
type Est = { nx: number; ny: number; t: number };

// Fit one line near a predicted position: weighted regression in a band
// that narrows (0.3", then a tenth, then just the line's width).
function refineLine(lp: LinePixels, pred: Est, p: number): GridLine | null {
  const { xs, ys, ws, n } = lp;
  const wide = 0.3 * p;
  let idx = new Int32Array(4096), m = 0;
  for (let i = 0; i < n; i++) {
    const r = xs[i] * pred.nx + ys[i] * pred.ny - pred.t;
    if (r > wide || r < -wide) continue;
    if (m === idx.length) { const g = new Int32Array(m * 2); g.set(idx); idx = g; }
    idx[m++] = i;
  }
  if (m < 8) return null;
  const u = 2.5 * lp.unit;
  const bands = [wide, Math.max(5, 0.1 * p, u), Math.max(3, 0.035 * p, u)];
  let L = pred;
  for (const band of bands) {
    const { nx, ny, t } = L;
    let sw = 0, ss = 0, sr = 0, sss = 0, ssr = 0;
    for (let j = 0; j < m; j++) {
      const i = idx[j];
      const r = xs[i] * nx + ys[i] * ny - t;
      if (r > band || r < -band) continue;
      const s = ys[i] * nx - xs[i] * ny, w = ws[i];
      sw += w; ss += w * s; sr += w * r; sss += w * s * s; ssr += w * s * r;
    }
    if (!(sw > 0)) return null;
    const ms = ss / sw, mr = sr / sw, vs = sss / sw - ms * ms;
    const slope = vs > 4 ? (ssr / sw - ms * mr) / vs : 0;
    // direction d + slope·n, where d = (−ny, nx) runs along the line
    let ux = -ny + slope * nx, uy = nx + slope * ny;
    const ul = Math.hypot(ux, uy); ux /= ul; uy /= ul;
    const px = (t + mr) * nx - ms * ny, py = (t + mr) * ny + ms * nx;
    L = { nx: uy, ny: -ux, t: uy * px - ux * py };
  }
  // the ink must sit on the line (junk spreads evenly across the band)
  const band = bands[bands.length - 1];
  let wAll = 0, wCore = 0, ss = 0, sss = 0, smin = Infinity, smax = -Infinity;
  for (let j = 0; j < m; j++) {
    const i = idx[j];
    const r = xs[i] * L.nx + ys[i] * L.ny - L.t;
    if (r > band || r < -band) continue;
    const s = ys[i] * L.nx - xs[i] * L.ny, w = ws[i];
    wAll += w; ss += w * s; sss += w * s * s;
    if (r <= band / 2 && r >= -band / 2) wCore += w;
    if (s < smin) smin = s;
    if (s > smax) smax = s;
  }
  if (!(wAll > 0) || wCore < 0.62 * wAll) return null;
  if (L.nx * pred.nx + L.ny * pred.ny < Math.cos((10 * Math.PI) / 180)) return null;
  const ms = ss / wAll, sd = Math.sqrt(Math.max(0, sss / wAll - ms * ms));
  const s0 = Math.max(smin, ms - 1.73 * sd), s1 = Math.min(smax, ms + 1.73 * sd);
  if (s1 - s0 < 0.5 * p) return null;
  return { k: 0, nx: L.nx, ny: L.ny, t: L.t, s0, s1, w: wAll, dens: wAll / (s1 - s0) };
}

// length of a line inside the w×h image
function chord(e: Est, w: number, h: number): number {
  const pts: { x: number; y: number }[] = [];
  if (Math.abs(e.ny) > 1e-9) for (const x of [0, w]) { const y = (e.t - e.nx * x) / e.ny; if (y >= 0 && y <= h) pts.push({ x, y }); }
  if (Math.abs(e.nx) > 1e-9) for (const y of [0, h]) { const x = (e.t - e.ny * y) / e.nx; if (x >= 0 && x <= w) pts.push({ x, y }); }
  let best = 0;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) best = Math.max(best, Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y));
  return best;
}

// Step outward from an anchor line an inch at a time, predicting each next
// line from the last two (perspective changes spacing and angle smoothly).
function follow(lp: LinePixels, anchor: GridLine, p: number, w: number, h: number): GridLine[] {
  const cx = w / 2, cy = h / 2;
  const geo = (l: GridLine) => ({ k: l.k, phi: Math.atan2(l.ny, l.nx), c: l.t - l.nx * cx - l.ny * cy });
  const lines: GridLine[] = [{ ...anchor, k: 0 }];
  for (const dir of [1, -1]) {
    const side = [geo(lines[0])];
    let misses = 0;
    for (let k = dir; Math.abs(k) <= 80; k += dir) {
      const a = side[side.length - 1], b = side.length > 1 ? side[side.length - 2] : null;
      let phi = a.phi, c = a.c + (k - a.k) * p, step = p;
      if (b) {
        const f = (k - a.k) / (a.k - b.k);
        phi = a.phi + (a.phi - b.phi) * f;
        c = a.c + (a.c - b.c) * f;
        step = (a.c - b.c) / (a.k - b.k);
      }
      const nx = Math.cos(phi), ny = Math.sin(phi);
      const pred = { nx, ny, t: c + nx * cx + ny * cy };
      if (chord(pred, w, h) < 0.5 * p) break;
      const f = refineLine(lp, pred, step);
      let ok = false;
      if (f) {
        const g = { ...geo(f), k };   // f.k is still 0 here
        const sp = (g.c - a.c) / (k - a.k);
        const tol = b ? [0.8, 1.25] : [0.72, 1.35];
        ok = sp > tol[0] * step && sp < tol[1] * step && Math.abs(g.phi - phi) < (3 * Math.PI) / 180;
        if (ok) { f.k = k; lines.push(f); side.push(g); misses = 0; }
      }
      if (!ok && ++misses > 1) break;
    }
  }
  return lines.sort((x, y) => x.k - y.k);
}

function median(v: number[]): number {
  if (!v.length) return 0;
  const s = [...v].sort((x, y) => x - y);
  return s[s.length >> 1];
}

// Minor half-inch lines: every other line consistently fainter. Keep the
// inch lines and renumber.
function inchLinesOnly(lines: GridLine[]): GridLine[] {
  const votes = [0, 0], ratios: number[] = [];
  for (let i = 1; i < lines.length; i++) {
    const a = lines[i - 1], b = lines[i];
    if (b.k !== a.k + 1) continue;
    const strong = a.dens >= b.dens ? a : b, weak = strong === a ? b : a;
    ratios.push(strong.dens / Math.max(1e-9, weak.dens));
    votes[((strong.k % 2) + 2) % 2]++;
  }
  const pairs = votes[0] + votes[1];
  if (pairs < 4) return lines;
  const par = votes[0] >= votes[1] ? 0 : 1;
  if (votes[par] < 0.85 * pairs || median(ratios) < 1.8) return lines;
  return lines.filter(l => ((l.k % 2) + 2) % 2 === par).map(l => ({ ...l, k: (l.k - par) / 2 }));
}

export function traceFamily(lp: LinePixels, phi0: number, p: number, w: number, h: number): GridLine[] {
  if (lp.n < 50 || !(p > 4)) return [];
  const phi = bestAngle(lp, phi0);
  const nx = Math.cos(phi), ny = Math.sin(phi);
  let best: GridLine[] = [];
  for (const t of ridges(lp, phi, p, 3)) {
    const anchor = refineLine(lp, { nx, ny, t }, p);
    if (!anchor) continue;
    const lines = follow(lp, anchor, p, w, h);
    if (lines.length > best.length) best = lines;
    if (best.length >= 4) break;
  }
  return inchLinesOnly(best);
}

// ── homography ──────────────────────────────────────────────────────────────
type M3 = number[];   // row-major 3×3

function solve(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const a = A.map((r, i) => [...r, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[piv][col])) piv = r;
    if (Math.abs(a[piv][col]) < 1e-12) return null;
    [a[col], a[piv]] = [a[piv], a[col]];
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = a[r][col] / a[col][col];
      if (f) for (let c = col; c <= n; c++) a[r][c] -= f * a[col][c];
    }
  }
  return a.map((r, i) => r[n] / r[i]);
}

const mul = (A: M3, B: M3): M3 => {
  const o = new Array(9).fill(0);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) o[i * 3 + j] += A[i * 3 + k] * B[k * 3 + j];
  return o;
};

function inv3(m: M3): M3 | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  return [A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det];
}

function apply(M: M3, x: number, y: number): { x: number; y: number } {
  const z = M[6] * x + M[7] * y + M[8];
  return { x: (M[0] * x + M[1] * y + M[2]) / z, y: (M[3] * x + M[4] * y + M[5]) / z };
}

// Each line of the x family is the target line X = k: every point q on it
// satisfies (h1 − k·h3)·q = 0, which is linear in H. Points are taken at the
// ends and middle of each fitted line, in normalised pixels.
type Obs = { u: number; v: number; k: number; fam: 0 | 1; line: number };

function solveH(obs: Obs[], persp: boolean, prev: number[] | null): number[] | null {
  const nu = persp ? 8 : 6;
  const S = Array.from({ length: nu }, () => new Array(nu).fill(0)), V = new Array(nu).fill(0);
  const row = new Array(nu);
  for (const o of obs) {
    row.fill(0);
    const base = o.fam === 0 ? 0 : 3;
    row[base] = o.u; row[base + 1] = o.v; row[base + 2] = 1;
    if (persp) { row[6] = -o.k * o.u; row[7] = -o.k * o.v; }
    // algebraic → geometric error: divide by the projective depth
    let w = 1;
    if (prev && persp) { const z = prev[6] * o.u + prev[7] * o.v + 1; w = 1 / (z * z); }
    for (let i = 0; i < nu; i++) {
      if (!row[i]) continue;
      V[i] += w * row[i] * o.k;
      for (let j = 0; j < nu; j++) S[i][j] += w * row[i] * row[j];
    }
  }
  const h = solve(S, V);
  if (!h) return null;
  return persp ? h : [...h, 0, 0];
}

function residuals(h: number[], obs: Obs[]): number[] {
  return obs.map(o => {
    const z = h[6] * o.u + h[7] * o.v + 1;
    const val = o.fam === 0 ? (h[0] * o.u + h[1] * o.v + h[2]) / z : (h[3] * o.u + h[4] * o.v + h[5]) / z;
    return val - o.k;
  });
}

export type Grid = {
  H: M3;                    // image px → target inches (x right, y up)
  Hi: M3;                   // target inches → image px
  xLines: GridLine[];
  yLines: GridLine[];
  rms: number;              // px, fitted lines vs the model
  perspective: boolean;
};

function fitHomography(xl: GridLine[], yl: GridLine[], w: number, h: number, p: number): Grid | null {
  const cx = w / 2, cy = h / 2;
  const lines = [xl.slice(), yl.slice()];
  for (let round = 0; round < 4; round++) {
    if (lines[0].length < 2 || lines[1].length < 2) return null;
    const obs: Obs[] = [];
    lines.forEach((fam, f) => fam.forEach((l, li) => {
      for (const s of [l.s0, (l.s0 + l.s1) / 2, l.s1]) {
        const x = l.t * l.nx - s * l.ny, y = l.t * l.ny + s * l.nx;
        obs.push({ u: (x - cx) / p, v: (y - cy) / p, k: l.k, fam: f as 0 | 1, line: li });
      }
    }));
    let persp = lines[0].length >= 4 && lines[1].length >= 4;
    let hv = solveH(obs, persp, null);
    if (hv && persp) hv = solveH(obs, persp, hv);
    // a wild perspective term means it isn't determined: fall back to affine
    if (persp && (!hv || Math.abs(hv[6]) > 0.15 || Math.abs(hv[7]) > 0.15)) { persp = false; hv = solveH(obs, false, null); }
    if (!hv) return null;
    const res = residuals(hv, obs);
    const rmsIn = Math.sqrt(res.reduce((s, r) => s + r * r, 0) / res.length);
    // worst line; drop it if it clearly disagrees, then refit
    let worst = -1, wf = 0, wv = 0;
    obs.forEach((o, i) => { if (Math.abs(res[i]) > wv) { wv = Math.abs(res[i]); worst = o.line; wf = o.fam; } });
    if (wv > Math.max(0.035, 4 * rmsIn) && lines[wf].length > 2 && round < 3) {
      lines[wf] = lines[wf].filter((_, i) => i !== worst);
      continue;
    }
    const Hn: M3 = [hv[0], hv[1], hv[2], hv[3], hv[4], hv[5], hv[6], hv[7], 1];
    const N: M3 = [1 / p, 0, -cx / p, 0, 1 / p, -cy / p, 0, 0, 1];
    const H = mul(Hn, N), Hi = inv3(H);
    if (!Hi) return null;
    return { H, Hi, xLines: lines[0], yLines: lines[1], rms: rmsIn * p, perspective: persp };
  }
  return null;
}

export function fitGrid(lp: LinePixels, w: number, h: number, hint: { phiX: number; phiY: number; p: number }): Grid | null {
  const xl = traceFamily(lp, hint.phiX, hint.p, w, h);
  const yl = traceFamily(lp, hint.phiY, hint.p, w, h);
  if (xl.length < 2 || yl.length < 2) return null;
  return fitHomography(xl, yl, w, h, hint.p);
}

// ── mapping ─────────────────────────────────────────────────────────────────
// pixel → inches (x right, y up); the origin is wherever the first lines were
export const toInches = (g: Grid, x: number, y: number) => apply(g.H, x, y);
// inches → pixel
export const toPixels = (g: Grid, ix: number, iy: number) => apply(g.Hi, ix, iy);

// The local frame at a pixel: pixels per inch along each axis, how far the
// axes are from square, and the line-normal angles there.
export function frameAt(g: Grid, x: number, y: number): { px: number; py: number; skewDeg: number; phiX: number; phiY: number } {
  const q = toInches(g, x, y), d = 0.05;
  const a = toPixels(g, q.x - d, q.y), b = toPixels(g, q.x + d, q.y);
  const c = toPixels(g, q.x, q.y - d), e = toPixels(g, q.x, q.y + d);
  const ex = { x: (b.x - a.x) / (2 * d), y: (b.y - a.y) / (2 * d) };
  const ey = { x: (e.x - c.x) / (2 * d), y: (e.y - c.y) / (2 * d) };
  const px = Math.hypot(ex.x, ex.y), py = Math.hypot(ey.x, ey.y);
  const cos = (ex.x * ey.x + ex.y * ey.y) / Math.max(1e-9, px * py);
  // a line X = const runs along ey; its normal is ey turned a quarter, pointing along +X
  let phiX = Math.atan2(-ey.x, ey.y);
  if (Math.cos(phiX) * ex.x + Math.sin(phiX) * ex.y < 0) phiX += Math.PI;
  let phiY = Math.atan2(-ex.x, ex.y);
  if (Math.cos(phiY) * ey.x + Math.sin(phiY) * ey.y < 0) phiY += Math.PI;
  const wrap = (v: number) => Math.atan2(Math.sin(v), Math.cos(v));
  return { px, py, skewDeg: Math.abs(90 - (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI), phiX: wrap(phiX), phiY: wrap(phiY) };
}

export function scaleAt(g: Grid, x: number, y: number): { px: number; py: number } {
  const f = frameAt(g, x, y);
  return { px: f.px, py: f.py };
}

// grid lines across a w×h image, for drawing (only the span the fit saw)
export type Segment = { x1: number; y1: number; x2: number; y2: number };
function clip(p1: { x: number; y: number }, p2: { x: number; y: number }, w: number, h: number): Segment | null {
  const nx = p2.y - p1.y, ny = p1.x - p2.x;
  const len = Math.hypot(nx, ny);
  if (len < 1e-9) return null;
  const e = { nx: nx / len, ny: ny / len, t: (nx * p1.x + ny * p1.y) / len };
  const pts: { x: number; y: number }[] = [];
  if (Math.abs(e.ny) > 1e-9) for (const x of [0, w]) { const y = (e.t - e.nx * x) / e.ny; if (y >= -1e-6 && y <= h + 1e-6) pts.push({ x, y }); }
  if (Math.abs(e.nx) > 1e-9) for (const y of [0, h]) { const x = (e.t - e.ny * y) / e.nx; if (x >= -1e-6 && x <= w + 1e-6) pts.push({ x, y }); }
  if (pts.length < 2) return null;
  let a = pts[0], b = pts[1], best = -1;
  for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) {
    const d = Math.hypot(pts[i].x - pts[j].x, pts[i].y - pts[j].y);
    if (d > best) { best = d; a = pts[i]; b = pts[j]; }
  }
  return { x1: a.x, y1: a.y, x2: b.x, y2: b.y };
}

export function gridSegments(g: Grid, w: number, h: number): Segment[] {
  const out: Segment[] = [];
  const kx = g.xLines.map(l => l.k), ky = g.yLines.map(l => l.k);
  const x0 = Math.min(...kx), x1 = Math.max(...kx), y0 = Math.min(...ky), y1 = Math.max(...ky);
  for (let k = x0; k <= x1; k++) { const s = clip(toPixels(g, k, y0), toPixels(g, k, y1), w, h); if (s) out.push(s); }
  for (let k = y0; k <= y1; k++) { const s = clip(toPixels(g, x0, k), toPixels(g, x1, k), w, h); if (s) out.push(s); }
  return out;
}
