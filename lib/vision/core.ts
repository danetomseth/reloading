// Image primitives for target analysis. Plain typed-array loops (no native
// image code), written to stay quick on the phone's JavaScript engine.

export type RGBA = { width: number; height: number; data: Uint8Array };
export type Plane = { w: number; h: number; d: Uint8Array };

// lo = darkest channel: any ink (black, blue, green, red) and holes are dark.
// nv = neutral value: strongly coloured pixels count as bright (their top
//      channel), everything else as its average brightness. Holes, black ink
//      and cardboard stay dark; coloured lines and aiming squares don't.
//
// Each channel is first scaled so the paper comes out white. Phone photos are
// often dim with a colour cast (bluish shade, a wide-gamut profile), and then
// an orange aiming mark's top channel falls well below the paper's brightest
// one, so it reads as dark as a hole and joins nearby holes into one blob.
export function channels(img: RGBA): { lo: Plane; nv: Plane } {
  const { width: w, height: h, data } = img;
  const n = w * h, step = data.length >= n * 4 ? 4 : 3;
  const lo = new Uint8Array(n), nv = new Uint8Array(n);
  const [gr, gg, gb] = paperGains(data, n, step);
  for (let i = 0, j = 0; i < n; i++, j += step) {
    let r = data[j] * gr, g = data[j + 1] * gg, b = data[j + 2] * gb;
    r = r > 255 ? 255 : r | 0; g = g > 255 ? 255 : g | 0; b = b > 255 ? 255 : b | 0;
    let mn = r < g ? r : g; if (b < mn) mn = b;
    let mx = r > g ? r : g; if (b > mx) mx = b;
    lo[i] = mn;
    nv[i] = mx > 0 && (mx - mn) * 20 >= mx * 9 ? mx : ((r + g + b) * 0.3333 + 0.5) | 0;
  }
  return { lo: { w, h, d: lo }, nv: { w, h, d: nv } };
}

// Per-channel gains that bring the paper to white: the 95th percentile of
// each channel stands for the paper (the brightest large thing in a target
// photo). Only brightens, and never by more than 2.5×.
function paperGains(data: Uint8Array, n: number, step: number): [number, number, number] {
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  const stride = Math.max(1, Math.floor(n / 60000));
  let cnt = 0;
  for (let i = 0; i < n; i += stride, cnt++) {
    const j = i * step;
    hist[0][data[j]]++; hist[1][data[j + 1]]++; hist[2][data[j + 2]]++;
  }
  return hist.map(hc => {
    let acc = 0, v = 255;
    for (; v > 0; v--) { acc += hc[v]; if (acc >= 0.05 * cnt) break; }
    return Math.min(2.5, Math.max(1, 250 / Math.max(1, v)));
  }) as [number, number, number];
}

// block maximum: a dilation and a downsample in one
export function downsampleMax(p: Plane, f: number): Plane {
  if (f <= 1) return p;
  const w = Math.ceil(p.w / f), h = Math.ceil(p.h / f);
  const d = new Uint8Array(w * h), src = p.d, sw = p.w;
  const col = new Int32Array(sw);
  for (let x = 0; x < sw; x++) col[x] = (x / f) | 0;
  for (let y = 0; y < p.h; y++) {
    const o = y * sw, r = ((y / f) | 0) * w;
    for (let x = 0; x < sw; x++) {
      const v = src[o + x], j = r + col[x];
      if (v > d[j]) d[j] = v;
    }
  }
  return { w, h, d };
}

// area-average downsample by an integer factor
export function downsample(p: Plane, f: number): Plane {
  if (f <= 1) return p;
  const w = Math.floor(p.w / f), h = Math.floor(p.h / f);
  const d = new Uint8Array(w * h), area = f * f, src = p.d, sw = p.w;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let s = 0;
      for (let j = 0; j < f; j++) {
        let o = (y * f + j) * sw + x * f;
        for (let i = 0; i < f; i++) s += src[o++];
      }
      d[y * w + x] = (s / area + 0.5) | 0;
    }
  }
  return { w, h, d };
}

// ── morphology: van Herk / Gil-Werman running max/min, O(1) per pixel ───────
// The padded run is cut into blocks of k; prefix and suffix extremes within
// each block combine into any window of k.
function run(src: Uint8Array, dst: Uint8Array, off: number, stride: number, n: number, k: number,
  isMax: boolean, buf: Uint8Array, g: Uint8Array, hb: Uint8Array) {
  const r = (k - 1) >> 1, L = Math.ceil((n + 2 * r) / k) * k, pad = isMax ? 0 : 255;
  buf.fill(pad, 0, r);
  if (stride === 1) buf.set(src.subarray(off, off + n), r);
  else for (let i = r, o = off, e = r + n; i < e; i++, o += stride) buf[i] = src[o];
  buf.fill(pad, r + n, L);
  if (isMax) {
    for (let b = 0; b < L; b += k) {
      const e = b + k;
      let v = buf[b]; g[b] = v;
      for (let i = b + 1; i < e; i++) { const x = buf[i]; if (x > v) v = x; g[i] = v; }
      v = buf[e - 1]; hb[e - 1] = v;
      for (let i = e - 2; i >= b; i--) { const x = buf[i]; if (x > v) v = x; hb[i] = v; }
    }
    for (let x = 0, o = off, j = k - 1; x < n; x++, o += stride, j++) { const a = hb[x], c = g[j]; dst[o] = a > c ? a : c; }
  } else {
    for (let b = 0; b < L; b += k) {
      const e = b + k;
      let v = buf[b]; g[b] = v;
      for (let i = b + 1; i < e; i++) { const x = buf[i]; if (x < v) v = x; g[i] = v; }
      v = buf[e - 1]; hb[e - 1] = v;
      for (let i = e - 2; i >= b; i--) { const x = buf[i]; if (x < v) v = x; hb[i] = v; }
    }
    for (let x = 0, o = off, j = k - 1; x < n; x++, o += stride, j++) { const a = hb[x], c = g[j]; dst[o] = a < c ? a : c; }
  }
}

const odd = (k: number) => Math.max(1, (Math.round(k) | 1));

function filter2(p: Plane, k: number, isMax: boolean): Plane {
  const { w, h } = p;
  k = odd(k);
  if (k <= 1) return { w, h, d: p.d.slice() };
  const tmp = new Uint8Array(w * h), out = new Uint8Array(w * h);
  const L = Math.max(w, h) + 2 * k;
  const buf = new Uint8Array(L), g = new Uint8Array(L), hb = new Uint8Array(L);
  for (let y = 0; y < h; y++) run(p.d, tmp, y * w, 1, w, k, isMax, buf, g, hb);
  for (let x = 0; x < w; x++) run(tmp, out, x, w, h, k, isMax, buf, g, hb);
  return { w, h, d: out };
}

export const dilate = (p: Plane, k: number) => filter2(p, k, true);
export const erode = (p: Plane, k: number) => filter2(p, k, false);
// fills dark features narrower than k (thin lines vanish, holes stay)
export const closing = (p: Plane, k: number) => erode(dilate(p, k), k);

// black top-hat: thin dark features (lines) light up, everything else ~0
export function topHat(p: Plane, k: number): Plane {
  const c = closing(p, k);
  const d = c.d, s = p.d;
  for (let i = 0; i < d.length; i++) d[i] = d[i] - s[i];
  return c;
}

// separable box blur with edge clamping
export function boxBlur(p: Plane, k: number): Plane {
  const { w, h } = p;
  const r = Math.max(1, (k - 1) >> 1);
  const tmp = new Float32Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const o = y * w;
    let s = 0;
    for (let i = -r; i <= r; i++) s += p.d[o + Math.min(w - 1, Math.max(0, i))];
    for (let x = 0; x < w; x++) {
      tmp[o + x] = s;
      s += p.d[o + Math.min(w - 1, x + r + 1)] - p.d[o + Math.max(0, x - r)];
    }
  }
  const inv = 1 / ((2 * r + 1) * (2 * r + 1));
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let i = -r; i <= r; i++) s += tmp[Math.min(h - 1, Math.max(0, i)) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = (s * inv + 0.5) | 0;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return { w, h, d: out };
}

export function crop(p: Plane, x0: number, y0: number, x1: number, y1: number): Plane {
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(p.w, Math.ceil(x1)); y1 = Math.min(p.h, Math.ceil(y1));
  const w = Math.max(1, x1 - x0), h = Math.max(1, y1 - y0), d = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) d.set(p.d.subarray((y0 + y) * p.w + x0, (y0 + y) * p.w + x0 + w), y * w);
  return { w, h, d };
}

// value below which `frac` of the plane's pixels fall
export function percentile(p: Plane, frac: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < p.d.length; i++) hist[p.d[i]]++;
  const target = frac * p.d.length;
  let acc = 0;
  for (let v = 0; v < 256; v++) { acc += hist[v]; if (acc >= target) return v; }
  return 255;
}

export const oddSize = odd;
