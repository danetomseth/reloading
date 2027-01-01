// Measures the synthetic targets from make-targets.py the way the phone does
// (900 px first look, then a 120 px/in close-up of each group) and compares
// with the true hole positions.  npx tsx scripts/vision/check-targets.ts [dir]
import fs from 'fs';
import path from 'path';
import jpeg from 'jpeg-js';
import { analyzeGroup, analyzeOverview, cropRect, failed, groupHint, holesToInches } from '../../lib/vision/target';
import type { RGBA } from '../../lib/vision/core';

const DIR = process.argv[2] ?? path.join(__dirname, 'out');
type Img = RGBA;
const decode = (b: Buffer | Uint8Array): Img => { const r = jpeg.decode(b, { useTArray: true }); return { width: r.width, height: r.height, data: r.data }; };
const reencode = (img: Img, q: number) => decode(jpeg.encode({ width: img.width, height: img.height, data: Buffer.from(img.data) }, q).data);

// area-average resample of a source rectangle to w×h (like the phone's resize)
function resample(src: Img, rx: number, ry: number, rw: number, rh: number, w: number, h: number): Img {
  const out = new Uint8Array(w * h * 4), sx = rw / w, sy = rh / h;
  for (let y = 0; y < h; y++) {
    const y0 = ry + y * sy, y1 = y0 + sy;
    for (let x = 0; x < w; x++) {
      const x0 = rx + x * sx, x1 = x0 + sx;
      let r = 0, g = 0, b = 0, a = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        if (yy < 0 || yy >= src.height) continue;
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          if (xx < 0 || xx >= src.width) continue;
          const wgt = wy * (Math.min(x1, xx + 1) - Math.max(x0, xx)), o = (yy * src.width + xx) * 4;
          r += src.data[o] * wgt; g += src.data[o + 1] * wgt; b += src.data[o + 2] * wgt; a += wgt;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = 255;
    }
  }
  return { width: w, height: h, data: out };
}

type P = { x: number; y: number };
const stats = (p: P[]) => {
  const n = p.length, cx = p.reduce((s, q) => s + q.x, 0) / n, cy = p.reduce((s, q) => s + q.y, 0) / n;
  let es = 0;
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) es = Math.max(es, Math.hypot(p[i].x - p[j].x, p[i].y - p[j].y));
  return { es, mr: p.reduce((s, q) => s + Math.hypot(q.x - cx, q.y - cy), 0) / n };
};

type Truth = { file: string; cal: number; n: number; desc: string; groups: { shots: [number, number][]; centerPx: [number, number] }[] };
const cases: Truth[] = JSON.parse(fs.readFileSync(path.join(DIR, 'truth.json'), 'utf8'));
const errs: { es: number; mr: number; ragged: boolean }[] = [];
let exact = 0, total = 0, fails = 0;
cases.forEach((c, ci) => {
  const full = decode(fs.readFileSync(path.join(DIR, c.file)));
  const s0 = 900 / Math.max(full.width, full.height);
  const ov = reencode(resample(full, 0, 0, full.width, full.height, Math.round(full.width * s0), Math.round(full.height * s0)), 90);
  const o = analyzeOverview(ov, c.n, c.cal);
  if (failed(o)) { console.log(`#${ci} ${c.desc}: FAIL overview ${o.error}`); fails++; return; }
  const which = c.groups.length > 1 ? o.groups.map((_, i) => i) : [o.primary];
  for (const gi of which) {
    total++;
    const g = o.groups[gi], r = cropRect(o, g), hint = groupHint(o, g);
    const ox = r.x0 / s0, oy = r.y0 / s0, ow = (r.x1 - r.x0) / s0, oh = (r.y1 - r.y0) / s0;
    const s1 = Math.min(1, 120 / (hint.pxPerIn / s0), 1100 / Math.max(ow, oh));
    const crop = reencode(resample(full, ox, oy, ow, oh, Math.round(ow * s1), Math.round(oh * s1)), 92);
    const map = (x: number, y: number) => ({ x: (x / s0 - ox) * s1, y: (y / s0 - oy) * s1 });
    const f0 = map(g.x0, g.y0), f1 = map(g.x1, g.y1);
    const res = analyzeGroup(crop, { shots: c.n, holeDiaIn: c.cal, phiX: hint.phiX, phiY: hint.phiY, pxPerIn: (hint.pxPerIn / s0) * s1, focus: { x0: f0.x, y0: f0.y, x1: f1.x, y1: f1.y } });
    // the true group nearest this one
    const gc = { x: g.cx / s0, y: g.cy / s0 };
    const truth = c.groups.reduce((b, t) => (Math.hypot(t.centerPx[0] - gc.x, t.centerPx[1] - gc.y) < Math.hypot(b.centerPx[0] - gc.x, b.centerPx[1] - gc.y) ? t : b));
    if (failed(res)) { console.log(`#${ci}.${gi} ${c.desc}: FAIL group ${res.error}`); fails++; continue; }
    const d = stats(holesToInches(res.grid, res.holes)), t = stats(truth.shots.map(([x, y]) => ({ x, y })));
    if (res.holes.length === c.n) exact++;
    errs.push({ es: Math.abs(d.es - t.es), mr: Math.abs(d.mr - t.mr), ragged: /ragged/.test(c.desc) });
    console.log(`#${ci}${c.groups.length > 1 ? '.' + gi : ''} ${c.desc.padEnd(26)} holes ${res.holes.length}/${c.n}  ES ${d.es.toFixed(3)} vs ${t.es.toFixed(3)}  MR ${d.mr.toFixed(3)} vs ${t.mr.toFixed(3)}  groups ${o.groups.length}/${c.groups.length}`);
  }
});
const med = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s[s.length >> 1] ?? NaN; };
const sep = errs.filter(e => !e.ragged);
console.log(`\nseparable groups: |ES error| median ${med(sep.map(e => e.es)).toFixed(3)}" max ${Math.max(...sep.map(e => e.es)).toFixed(3)}" · |MR error| median ${med(sep.map(e => e.mr)).toFixed(3)}" max ${Math.max(...sep.map(e => e.mr)).toFixed(3)}"`);
console.log(`holes found exactly: ${exact}/${total}; failures: ${fails}`);
