// Reading weather values out of a Kestrel's Bluetooth data.
//
// Kestrel doesn't publish its LiNK format, and the layout differs between
// models and firmware. So the app learns it from the meter itself: you type
// what the Kestrel's screen shows, and every number packed into its recent
// Bluetooth messages is tried (byte position, size, byte order, decimal
// scale, units) until the one that matches is found. Fields that hold steady
// and match again on a later try are preferred, so a lucky coincidence
// doesn't stick.

export type Quantity = 'temp' | 'humidity' | 'pressure' | 'wind' | 'da';

export const QUANTITIES: { key: Quantity; label: string; unit: string; min: number; max: number; tol: number; digits: number; steady: boolean }[] = [
  { key: 'temp',     label: 'Temperature',      unit: '°F',   min: -40,   max: 140,   tol: 0.6,   digits: 1, steady: true },
  { key: 'humidity', label: 'Humidity',         unit: '%',    min: 0,     max: 100,   tol: 1.2,   digits: 0, steady: true },
  { key: 'pressure', label: 'Station pressure', unit: 'inHg', min: 15,    max: 32.5,  tol: 0.025, digits: 2, steady: true },
  { key: 'wind',     label: 'Wind',             unit: 'mph',  min: 0,     max: 80,    tol: 0.4,   digits: 1, steady: false },
  { key: 'da',       label: 'Density altitude', unit: 'ft',   min: -4000, max: 20000, tol: 40,    digits: 0, steady: true },
];

export type FieldType = 'u8' | 'i8' | 'u16le' | 'i16le' | 'u16be' | 'i16be' | 'u24le' | 'i24le' | 'u32le' | 'i32le' | 'ascii';
export type Field = { char: string; type: FieldType; offset: number; scale: number; unit: string };
export type FieldMap = Partial<Record<Quantity, Field>>;
export type Snapshot = { bytes: Uint8Array; at: number };
export type History = Record<string, Snapshot[]>;   // characteristic uuid → recent messages, newest last

const UNITS: Record<Quantity, { id: string; to: (v: number) => number }[]> = {
  temp:     [{ id: '°F', to: v => v }, { id: '°C', to: v => (v * 9) / 5 + 32 }],
  humidity: [{ id: '%', to: v => v }],
  pressure: [
    { id: 'inHg', to: v => v }, { id: 'hPa', to: v => v * 0.02953 }, { id: 'Pa', to: v => v * 0.0002953 },
    { id: 'kPa', to: v => v * 0.2953 }, { id: 'psi', to: v => v * 2.03602 },
  ],
  wind:     [
    { id: 'mph', to: v => v }, { id: 'm/s', to: v => v * 2.23694 }, { id: 'km/h', to: v => v * 0.621371 },
    { id: 'kt', to: v => v * 1.15078 }, { id: 'ft/min', to: v => v / 88 },
  ],
  da:       [{ id: 'ft', to: v => v }, { id: 'm', to: v => v * 3.28084 }],
};
const SCALES = [1, 0.1, 0.01, 0.001, 0.0001];
const TYPES: { type: FieldType; size: number }[] = [
  { type: 'u16le', size: 2 }, { type: 'i16le', size: 2 }, { type: 'u16be', size: 2 }, { type: 'i16be', size: 2 },
  { type: 'u8', size: 1 }, { type: 'i8', size: 1 }, { type: 'u24le', size: 3 }, { type: 'i24le', size: 3 },
  { type: 'u32le', size: 4 }, { type: 'i32le', size: 4 },
];

const asciiNumbers = (b: Uint8Array): number[] => {
  let s = '';
  for (let i = 0; i < b.length; i++) s += b[i] >= 32 && b[i] < 127 ? String.fromCharCode(b[i]) : ' ';
  return (s.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
};
const isText = (b: Uint8Array) => b.length > 0 && Array.from(b).every(v => (v >= 32 && v < 127) || v === 0 || v === 10 || v === 13);

export function readRaw(b: Uint8Array, type: FieldType, o: number): number | null {
  if (type === 'ascii') { const n = asciiNumbers(b); return o < n.length ? n[o] : null; }
  const size = TYPES.find(t => t.type === type)!.size;
  if (o < 0 || o + size > b.length) return null;
  switch (type) {
    case 'u8': return b[o];
    case 'i8': return (b[o] << 24) >> 24;
    case 'u16le': return b[o] | (b[o + 1] << 8);
    case 'i16le': return ((b[o] | (b[o + 1] << 8)) << 16) >> 16;
    case 'u16be': return (b[o] << 8) | b[o + 1];
    case 'i16be': return (((b[o] << 8) | b[o + 1]) << 16) >> 16;
    case 'u24le': return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16);
    case 'i24le': return ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) << 8) >> 8;
    case 'u32le': return (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
    case 'i32le': return b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
  }
  return null;
}

export function decode(f: Field, q: Quantity, b: Uint8Array): number | null {
  const raw = readRaw(b, f.type, f.offset);
  const u = UNITS[q].find(x => x.id === f.unit);
  if (raw == null || !u) return null;
  const v = u.to(raw * f.scale);
  const spec = QUANTITIES.find(x => x.key === q)!;
  return Number.isFinite(v) && v >= spec.min && v <= spec.max ? v : null;
}

export const fieldKey = (f: Field) => `${f.char}|${f.type}|${f.offset}|${f.scale}|${f.unit}`;
export const describeField = (f: Field) =>
  `${f.type === 'ascii' ? `number #${f.offset + 1} in the text` : `${f.type} at byte ${f.offset}`}, ×${f.scale} ${f.unit}`;

type Cand = { field: Field; err: number; score: number };

// Every field that reads as `value` in one of the recent messages, best first.
const span = (f: Field): [number, number] =>
  f.type === 'ascii' ? [f.offset, f.offset + 1] : [f.offset, f.offset + TYPES.find(t => t.type === f.type)!.size];
const overlaps = (a: Field, b: Field) =>
  a.char === b.char && (a.type === 'ascii') === (b.type === 'ascii') && span(a)[0] < span(b)[1] && span(b)[0] < span(a)[1];

export function candidates(q: Quantity, value: number, hist: History, opts: { preferChar?: (uuid: string) => boolean; prior?: string[]; taken?: Field[] } = {}): Cand[] {
  const spec = QUANTITIES.find(x => x.key === q)!;
  const units = UNITS[q];
  const found = new Map<string, Cand>();
  for (const [char, snaps] of Object.entries(hist)) {
    if (!snaps.length) continue;
    const latest = snaps[snaps.length - 1].bytes;
    const layouts: { type: FieldType; offset: number }[] = [];
    if (isText(latest)) asciiNumbers(latest).forEach((_, i) => layouts.push({ type: 'ascii', offset: i }));
    else for (const t of TYPES) for (let o = 0; o + t.size <= latest.length; o++) layouts.push({ type: t.type, offset: o });
    for (const { type, offset } of layouts) {
      for (const u of units) {
        for (const scale of type === 'ascii' ? [1] : SCALES) {
          const field: Field = { char, type, offset, scale, unit: u.id };
          if (opts.taken?.some(t => overlaps(t, field))) continue;
          // closest reading in the recent messages (wind moves while you type)
          let best = Infinity;
          const vals: number[] = [];
          for (const s of snaps) {
            const raw = readRaw(s.bytes, type, offset);
            if (raw == null) continue;
            const v = u.to(raw * scale);
            vals.push(v);
            best = Math.min(best, Math.abs(v - value));
          }
          if (!(best <= spec.tol)) continue;
          // steady quantities mustn't jump around between messages; wind
          // gusts, but not across its whole range
          const spread = vals.length ? Math.max(...vals) - Math.min(...vals) : 0;
          if (spec.steady && spread > Math.max(4 * spec.tol, 0.02 * Math.abs(value))) continue;
          if (!spec.steady && spread > Math.max(3, 1.2 * value)) continue;
          if (vals.some(v => v < spec.min || v > spec.max)) continue;
          let score = 3 - best / spec.tol;
          if (type === 'ascii') score += 1.5;
          else {
            const size = TYPES.find(t => t.type === type)!.size;
            if (size === 2) score += 1;
            if (type.endsWith('le')) score += 0.5;
            if (size > 1 && offset % 2 === 0) score += 0.6;
            // temperatures and altitudes can go below zero
            const signed = type.startsWith('i');
            if (signed === (q === 'temp' || q === 'da')) score += 0.25;
            score -= 0.15 * SCALES.indexOf(scale);
          }
          if (u.id === units[0].id || (q === 'temp' && u.id === '°C') || (q === 'pressure' && u.id === 'hPa') || (q === 'wind' && u.id === 'm/s')) score += 0.4;
          if (opts.preferChar?.(char)) score += 2;
          const key = fieldKey(field);
          if (opts.prior?.includes(key)) score += 6;
          const prev = found.get(key);
          if (!prev || prev.score < score) found.set(key, { field, err: best, score });
        }
      }
    }
  }
  return [...found.values()].sort((a, b) => b.score - a.score);
}

// Learn fields for the values read off the Kestrel's screen. Steady values go
// first so their bytes can't be mistaken for the wind.
export function learn(entries: Partial<Record<Quantity, number>>, hist: History, current: FieldMap,
  opts: { preferChar?: (uuid: string) => boolean; prior?: Partial<Record<Quantity, string[]>> } = {}):
  { map: FieldMap; learned: Quantity[]; failed: Quantity[]; prior: Partial<Record<Quantity, string[]>> } {
  const map: FieldMap = { ...current };
  const learned: Quantity[] = [], failed: Quantity[] = [];
  const prior: Partial<Record<Quantity, string[]>> = { ...opts.prior };
  const order = QUANTITIES.filter(x => entries[x.key] != null && Number.isFinite(entries[x.key]!)).sort((a, b) => Number(b.steady) - Number(a.steady));
  for (const spec of order) delete map[spec.key];
  for (const spec of order) {
    const taken = Object.values(map).filter((f): f is Field => !!f);
    const c = candidates(spec.key, entries[spec.key]!, hist, { preferChar: opts.preferChar, prior: opts.prior?.[spec.key], taken });
    if (!c.length) { failed.push(spec.key); if (current[spec.key]) map[spec.key] = current[spec.key]; continue; }
    map[spec.key] = c[0].field;
    learned.push(spec.key);
    prior[spec.key] = c.slice(0, 40).map(x => fieldKey(x.field));
  }
  return { map, learned, failed, prior };
}
