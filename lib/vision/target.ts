// Measuring a group from a photo of a 1" grid target.
//
// Stage 1 (overview, ~900 px): find the grid and every hole-like blob, and
// cluster them into groups (load-development targets often carry several).
// Stage 2 (close-up): the phone crops the original photo around the chosen
// group at high resolution; the grid is re-fitted locally (which also absorbs
// perspective) and the holes are located to a fraction of a pixel.
import { Plane, RGBA, channels, downsample } from './core';
import { Coarse, Grid, coarseGrid, fitGrid, frameAt, lineImage, linePixels, toInches } from './grid';
import { Blob, Pt, clusterBlobs, darkMap, holeCandidates, placeHoles } from './holes';

export type Rect = { x0: number; y0: number; x1: number; y1: number };
export type GroupBox = Rect & { blobs: number[]; est: number; cx: number; cy: number };

export type Overview = {
  width: number; height: number;
  coarse: Coarse;
  grid: Grid | null;
  pxPerIn: number;
  a1: number;
  blobs: Blob[];
  groups: GroupBox[];
  primary: number;          // index into groups, -1 if none
};

export type GroupResult = {
  width: number; height: number;
  grid: Grid;
  pxPerIn: number;
  squareness: number;       // px/in across vs up; 1 = photo square to the target
  skewDeg: number;          // grid axes' departure from 90° at the group
  rPx: number;              // visible hole radius
  rel: Plane;               // darkness map, for snapping taps
  holes: Pt[];              // crop pixels
  split: boolean;           // touching holes were separated by fitting
};

export type Fail = { error: 'grid' | 'holes' };
export const failed = (r: unknown): r is Fail => !!r && typeof r === 'object' && 'error' in (r as object);

function groupBox(blobs: Blob[], ids: number[], a1: number): GroupBox {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, sx = 0, sy = 0, sa = 0, est = 0;
  for (const i of ids) {
    const b = blobs[i];
    x0 = Math.min(x0, b.x0); y0 = Math.min(y0, b.y0); x1 = Math.max(x1, b.x1); y1 = Math.max(y1, b.y1);
    sx += b.cx * b.area; sy += b.cy * b.area; sa += b.area;
    est += Math.max(1, Math.round(b.area / a1));
  }
  return { blobs: ids, est, x0, y0, x1, y1, cx: sx / sa, cy: sy / sa };
}

// blob from a copy reduced by f, in full-size pixels (pixel list dropped)
const scaleBlob = (b: Blob, f: number): Blob => ({
  ...b, area: b.area * f * f, cx: b.cx * f + (f - 1) / 2, cy: b.cy * f + (f - 1) / 2,
  x0: b.x0 * f, y0: b.y0 * f, x1: b.x1 * f + f - 1, y1: b.y1 * f + f - 1, px: new Int32Array(0),
});

const gap = (a: GroupBox, b: GroupBox) =>
  Math.max(0, Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1), Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1));

export function analyzeOverview(img: RGBA, shots: number, holeDiaIn: number): Overview | Fail {
  const { lo, nv } = channels(img);
  const li = lineImage(lo, Math.round(Math.max(lo.w, lo.h) / 480));
  const coarse = coarseGrid(li);
  if (!coarse || coarse.score < 0.1) return { error: 'grid' };
  let pxPerIn = (coarse.pX + coarse.pY) / 2;
  let grid = fitGrid(linePixels(li), lo.w, lo.h, { phiX: coarse.phiX, phiY: coarse.phiY, p: pxPerIn });
  if (grid) {
    const f = frameAt(grid, img.width / 2, img.height / 2);
    const s = Math.sqrt(f.px * f.py), r = s / pxPerIn;
    // (×2 when the coarse spacing came from fainter half-inch lines)
    if (Math.abs(r - 1) < 0.25 || Math.abs(r - 2) < 0.3) pxPerIn = s;
    else grid = null;
  }
  // Holes only need finding here, not measuring: when they are big enough,
  // look on a half-size copy (much quicker) and scale the blobs back up.
  const fh = holeDiaIn * pxPerIn >= 8 ? 2 : 1;
  const rel = darkMap(fh > 1 ? downsample(nv, fh) : nv, pxPerIn / fh);
  const found = holeCandidates(rel, pxPerIn / fh, holeDiaIn, shots);
  const cand = fh > 1 ? { ...found, a1: found.a1 * fh * fh, r: found.r * fh, blobs: found.blobs.map(b => scaleBlob(b, fh)) } : found;
  const blobs = cand.blobs;
  let groups = clusterBlobs(blobs, 1.6 * pxPerIn).map(ids => groupBox(blobs, ids, cand.a1));
  if (!groups.length) return { width: img.width, height: img.height, coarse, grid, pxPerIn, a1: cand.a1, blobs, groups, primary: -1 };

  // the group that best matches the shot count, then the darker, then the more central
  const score = (g: GroupBox) => {
    const dark = g.blobs.reduce((s, i) => s + blobs[i].dark, 0) / g.blobs.length;
    const off = Math.hypot(g.cx - img.width / 2, g.cy - img.height / 2) / Math.max(img.width, img.height);
    return -Math.abs(g.est - shots) * 10 + dark / 255 - off;
  };
  let primary = 0;
  groups.forEach((g, i) => { if (score(g) > score(groups[primary])) primary = i; });
  // a wide group can split into pieces: pull in near pieces while under the count
  for (let guard = 0; guard < 10 && groups[primary].est < shots; guard++) {
    let near = -1;
    groups.forEach((g, i) => {
      if (i === primary || g.est + groups[primary].est > shots) return;
      if (gap(g, groups[primary]) > 4 * pxPerIn) return;
      if (near < 0 || gap(g, groups[primary]) < gap(groups[near], groups[primary])) near = i;
    });
    if (near < 0) break;
    const merged = groupBox(blobs, [...groups[primary].blobs, ...groups[near].blobs], cand.a1);
    const keep = groups.filter((_, i) => i !== primary && i !== near);
    groups = [...keep, merged];
    primary = groups.length - 1;
  }
  // a lone, small, pale blob away from the main group is print (a digit),
  // not a hole: holes are as dark as each other
  const main = groups[primary];
  const darks = main.blobs.map(i => blobs[i].dark).sort((a, b) => a - b);
  const ref = darks[darks.length >> 1];
  groups = groups.filter(g => g === main || !(g.blobs.length === 1 && blobs[g.blobs[0]].dark < 0.65 * ref && blobs[g.blobs[0]].area < 0.8 * cand.a1));
  primary = groups.indexOf(main);
  // reading order: rows top to bottom, then left to right
  const order = groups.map((g, i) => ({ g, i }))
    .sort((a, b) => (Math.abs(a.g.cy - b.g.cy) > 1.5 * pxPerIn ? a.g.cy - b.g.cy : a.g.cx - b.g.cx));
  const sorted = order.map(o => o.g);
  return {
    width: img.width, height: img.height, coarse, grid, pxPerIn, a1: cand.a1, blobs,
    groups: sorted, primary: order.findIndex(o => o.i === primary),
  };
}

// Where to crop the original photo for a group (overview pixels): the group
// plus a margin, never smaller than a few inches so the grid fit has lines.
// A group near the edge of the grid or the photo leaves only a few lines in
// a small crop (the fit needs three each way, and holes, print and aiming
// marks hide some), so the window is at least 4.5" and slides inward at the
// photo's edges rather than being cut short.
export function cropRect(ov: Overview, g: GroupBox, marginIn = 1.5, minIn = 4.5): Rect {
  const P = groupHint(ov, g).pxPerIn;
  const cx = (g.x0 + g.x1) / 2, cy = (g.y0 + g.y1) / 2;
  const hw = Math.max((g.x1 - g.x0) / 2 + marginIn * P, (minIn * P) / 2);
  const hh = Math.max((g.y1 - g.y0) / 2 + marginIn * P, (minIn * P) / 2);
  const span = (c: number, half: number, size: number): [number, number] => {
    if (2 * half >= size) return [0, size];
    const lo = Math.min(Math.max(0, c - half), size - 2 * half);
    return [lo, lo + 2 * half];
  };
  const [x0, x1] = span(cx, hw, ov.width), [y0, y1] = span(cy, hh, ov.height);
  return { x0, y0, x1, y1 };
}

// Line angles and scale where a group sits (overview pixels): perspective
// changes both across a photo, so the whole-photo average isn't used.
export function groupHint(ov: Overview, g: GroupBox): { phiX: number; phiY: number; pxPerIn: number } {
  if (ov.grid) {
    const f = frameAt(ov.grid, g.cx, g.cy);
    const s = Math.sqrt(f.px * f.py);
    if (s > 0 && Math.abs(s / ov.pxPerIn - 1) < 0.4) return { phiX: f.phiX, phiY: f.phiY, pxPerIn: s };
  }
  return { phiX: ov.coarse.phiX, phiY: ov.coarse.phiY, pxPerIn: ov.pxPerIn };
}

export function analyzeGroup(img: RGBA, o: {
  shots: number; holeDiaIn: number; phiX: number; phiY: number; pxPerIn: number; focus: Rect;
}): GroupResult | Fail {
  const { lo, nv } = channels(img);
  // perspective bends lines across a photo, so measure the angle and spacing
  // here rather than trusting the whole-photo estimate
  const li = lineImage(lo, o.pxPerIn >= 200 ? 2 : 1);
  const local = coarseGrid(li);
  const hint = local && Math.abs((local.pX + local.pY) / 2 / o.pxPerIn - 1) < 0.3
    ? { phiX: local.phiX, phiY: local.phiY, p: (local.pX + local.pY) / 2 }
    : { phiX: o.phiX, phiY: o.phiY, p: o.pxPerIn };
  const grid = fitGrid(linePixels(li), lo.w, lo.h, hint);
  if (!grid || grid.xLines.length < 3 || grid.yLines.length < 3) return { error: 'grid' };
  const fx = (o.focus.x0 + o.focus.x1) / 2, fy = (o.focus.y0 + o.focus.y1) / 2;
  const fr = frameAt(grid, fx, fy);
  const P = Math.sqrt(fr.px * fr.py), ratio = P / hint.p;
  if (!(P > 0) || !((ratio > 0.65 && ratio < 1.35) || (ratio > 1.6 && ratio < 2.4))) return { error: 'grid' };
  const rel = darkMap(nv, P);
  const cand = holeCandidates(rel, P, o.holeDiaIn, o.shots);
  const pad = 0.6 * P;
  let mine = cand.blobs.filter(b => b.cx >= o.focus.x0 - pad && b.cx <= o.focus.x1 + pad && b.cy >= o.focus.y0 - pad && b.cy <= o.focus.y1 + pad);
  if (!mine.length && cand.blobs.length) {
    const cl = clusterBlobs(cand.blobs, 1.6 * P).map(ids => ids.map(i => cand.blobs[i]));
    const d = (bs: Blob[]) => Math.min(...bs.map(b => Math.hypot(b.cx - fx, b.cy - fy)));
    mine = cl.sort((a, b) => d(a) - d(b))[0];
  }
  if (!mine.length) return { error: 'holes' };
  const placed = placeHoles(mine, cand.a1, cand.r, img.width, o.shots);
  return {
    width: img.width, height: img.height, grid, pxPerIn: P,
    squareness: fr.px / fr.py, skewDeg: fr.skewDeg,
    rPx: cand.r, rel, holes: placed.pts, split: placed.split,
  };
}

// crop pixels → inches (x right, y up)
export const holesToInches = (grid: Grid, holes: Pt[]) => holes.map(h => toInches(grid, h.x, h.y));

// plain-language checks for the result screen
export function resultWarnings(r: GroupResult, shots: number, holeDiaIn: number): string[] {
  const w: string[] = [];
  if (Math.abs(r.squareness - 1) > 0.06 || r.skewDeg > 5) {
    w.push('The photo was taken at an angle. The measurement corrects for it, but a straight-on photo is more accurate.');
  }
  const seenDia = (2 * r.rPx) / r.pxPerIn;
  if (seenDia > holeDiaIn * 1.6 || seenDia < holeDiaIn * 0.55) {
    w.push(`Holes measure about ${seenDia.toFixed(2)}" across, but this load is ${holeDiaIn.toFixed(3)}". Check the bullet diameter, or that this is a 1" grid.`);
  }
  if (r.holes.length < shots) w.push(`Found ${r.holes.length} of ${shots} holes. Tap where a missing one is, or tap a hole twice if two shots went through it.`);
  if (r.holes.length > shots) w.push(`Found ${r.holes.length} holes but you fired ${shots}. Tap a mark to remove it.`);
  if (r.split) w.push('Some holes touch. Their centers were estimated from the shape of the ragged hole; check them on the photo.');
  return w;
}
