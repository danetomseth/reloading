// Published load data: the start and max charges, velocities and COAL that a
// powder or bullet maker prints for a cartridge, bullet and powder.
//
// The app never makes these numbers up. Each row is copied by you from the
// maker's current data, with its source and the date you checked it. The app
// uses them to place a load inside its published range, plan a ladder that
// stops at max, suggest seating and trim lengths, and flag a load that's over
// max or running faster than the book (a sign of higher pressure).
import type { Load, PublishedLoad, Rifle } from './supabase';
import { num } from './ballisticProfile';
import { cartridgeOf, parseCartridge } from './calibers';

// ── matching ────────────────────────────────────────────────────────────────
// "Hodgdon H4350" = "H4350"; "Alliant Reloder 16" = "RL-16" = "RL16".
// IMR 4350 and H4350 stay different powders.
export function powderKey(s?: string | null): string {
  let t = ` ${(s || '').toLowerCase()} `;
  t = t.replace(/reload(?:er|ed)|reloder|\brl(?=[\s-]?\d)/g, ' rl ');
  t = t.replace(/\b(winchester|win)\b/g, ' w ');
  t = t.replace(/\b(hodgdon|alliant|vihtavuori|vv|accurate|ramshot|western|norma|shooters world|lovex|reload swiss|adi|somchem|vectan|maxam)\b/g, ' ');
  t = t.replace(/\baa(?=\s?\d)/g, ' ');
  return t.replace(/[^a-z0-9]/g, '');
}

const MAKERS = ['hornady', 'berger', 'sierra', 'nosler', 'lapua', 'barnes', 'norma', 'swift', 'speer', 'cutting edge', 'hammer', 'badlands', 'warner', 'peterson'];
const MODELS: [RegExp, string][] = [
  [/\beld[\s-]?match\b|\beld[\s-]?m\b/g, 'eldm'], [/\beld[\s-]?x\b/g, 'eldx'], [/\beld[\s-]?vt\b/g, 'eldvt'],
  [/\ba[\s-]?tip\b/g, 'atip'], [/\bv[\s-]?max\b/g, 'vmax'], [/\bcx\b/g, 'cx'],
  [/\blong range hybrid target\b|\blr hybrid target\b|\blrht\b/g, 'lrht'], [/\bhybrid target\b|\bhybrid\b/g, 'hybrid'],
  [/\bvld target\b/g, 'vldt'], [/\bvld hunting\b/g, 'vldh'], [/\belite hunter\b/g, 'eh'],
  [/\btipped matchking\b|\btmk\b/g, 'tmk'], [/\bmatchking\b|\bsmk\b|\bhpbt\b/g, 'mk'],
  [/\bgame ?changer\b/g, 'gc'], [/\bgame ?king\b/g, 'gk'], [/\bblitz ?king\b/g, 'bk'],
  [/\baccubond long range\b|\babrl\b/g, 'abrl'], [/\bballistic tip\b/g, 'bt'], [/\bparti?tion\b/g, 'partition'],
  [/\bscenar[\s-]?l\b/g, 'scenarl'],
];

export function bulletKey(name?: string | null): { maker: string; model: string } {
  let t = ` ${(name || '').toLowerCase()} `;
  const maker = MAKERS.find(m => t.includes(m)) ?? '';
  if (maker) t = t.replace(maker, ' ');
  for (const [re, k] of MODELS) t = t.replace(re, ` ${k} `);
  t = t.replace(/\d+(\.\d+)?\s*(gr|grains?)\b/g, ' ').replace(/\b(bullets?|match|target|hunting|grains?|gr)\b/g, ' ');
  return { maker, model: t.replace(/[^a-z0-9]/g, '') };
}

// 'exact': same maker and model; 'maker': one side names only the maker
export function bulletMatch(a: { bullet?: string; bullet_wt?: string }, b: { bullet?: string; bullet_wt?: string }): 'exact' | 'maker' | null {
  const wa = num(a.bullet_wt), wb = num(b.bullet_wt);
  if (wa == null || wb == null || Math.abs(wa - wb) > 0.6) return null;
  const ka = bulletKey(a.bullet), kb = bulletKey(b.bullet);
  if (ka.maker && kb.maker && ka.maker !== kb.maker) return null;
  if (ka.model && kb.model) return ka.model === kb.model || ka.model.includes(kb.model) || kb.model.includes(ka.model) ? 'exact' : null;
  return ka.maker && kb.maker ? 'maker' : null;
}

export const cartKey = (s?: string | null) =>
  (parseCartridge(s)?.label ?? s ?? '').toLowerCase().replace(/mm/g, '').replace(/[^a-z0-9.]/g, '');

// the cartridge a load is for: its rifle's, else its caliber field
export function loadCartridge(l: Partial<Load>, rifle?: Rifle | null): string {
  if (rifle) {
    const c = cartridgeOf(rifle);
    if (c && c !== 'Other') return c;
  }
  return parseCartridge(l.caliber)?.label ?? l.caliber ?? '';
}

export type Match = { entry: PublishedLoad; quality: 'exact' | 'maker' };

export function findPublished(l: Partial<Load>, rifle: Rifle | null | undefined, data: PublishedLoad[]): Match[] {
  const ck = cartKey(loadCartridge(l, rifle)), pk = powderKey(l.powder);
  if (!ck || !pk) return [];
  const out: Match[] = [];
  for (const e of data) {
    if (cartKey(e.cartridge) !== ck || powderKey(e.powder) !== pk) continue;
    const q = bulletMatch(l, e);
    if (q) out.push({ entry: e, quality: q });
  }
  return out.sort((a, b) => (a.quality === b.quality ? 0 : a.quality === 'exact' ? -1 : 1)
    || (b.entry.checked_on || '').localeCompare(a.entry.checked_on || ''));
}

// ── where a charge sits ─────────────────────────────────────────────────────
export type Zone = 'below' | 'band' | 'top' | 'over';
export const TOP_FRACTION = 0.97;   // the last 3% below max

export function placement(e: PublishedLoad, charge: number): { start: number | null; max: number; pct: number; zone: Zone } | null {
  const start = num(e.start_gr), max = num(e.max_gr);
  if (max == null || !(max > 0)) return null;
  const zone: Zone = charge > max + 1e-6 ? 'over'
    : charge >= TOP_FRACTION * max ? 'top'
      : start != null && charge < start - 1e-6 ? 'below' : 'band';
  return { start, max, pct: (100 * charge) / max, zone };
}

// every charge a load uses: a single charge, a range like "41.5-44.7", ladder steps
export function chargesOf(l: Partial<Load>): number[] {
  const out = (l.charge || '').match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  try {
    const steps = l.ladder ? JSON.parse(l.ladder) : [];
    if (Array.isArray(steps)) for (const s of steps) { const v = num(s?.charge); if (v != null) out.push(v); }
  } catch { /* no ladder */ }
  return out.filter(v => v > 0 && v < 300);
}

// ── velocity ────────────────────────────────────────────────────────────────
// A longer barrel adds speed; ~25 fps per inch is the usual rule of thumb for
// these cartridges (it varies), so the check below allows generous slack.
export const FPS_PER_INCH = 25;

export function bookVelocity(e: PublishedLoad, charge: number, barrelIn?: number | null): number | null {
  const s = num(e.start_gr), sv = num(e.start_fps), m = num(e.max_gr), mv = num(e.max_fps);
  if (m == null || mv == null) return null;
  let v: number;
  if (s != null && sv != null && m > s) v = sv + ((mv - sv) * (charge - s)) / (m - s);
  else if (Math.abs(charge - m) < 0.05) v = mv;
  else return null;
  const tb = num(e.barrel_in);
  if (barrelIn && tb) v += FPS_PER_INCH * (barrelIn - tb);
  return v;
}

// Speed well above the book for the same charge usually means more pressure.
export function fasterThanBook(e: PublishedLoad, l: Partial<Load>, rifle?: Rifle | null): { expected: number; measured: number; charge: number } | null {
  const charge = num(l.charge), measured = num(l.velocity);
  if (charge == null || measured == null || /\d\s*[-–]\s*\d/.test(l.charge || '')) return null;
  const expected = bookVelocity(e, charge, num(rifle?.barrel_len));
  if (expected == null) return null;
  return measured - expected > Math.max(60, 0.025 * expected) ? { expected, measured, charge } : null;
}

// ── ladder ──────────────────────────────────────────────────────────────────
// Start to max in even steps, at most ten charges, never past max.
const STEPS = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.8, 1, 1.5, 2];
export function ladderPlan(e: PublishedLoad): { start: number; step: number; charges: number[] } | null {
  const start = num(e.start_gr), max = num(e.max_gr);
  if (start == null || max == null || !(max > start)) return null;
  const span = max - start;
  const step = STEPS.find(s => span / s <= 9 + 1e-9) ?? 2;
  const n = Math.floor(span / step + 1e-9) + 1;
  const charges = Array.from({ length: n }, (_, i) => Math.round((start + i * step) * 10) / 10).filter(c => c <= max + 1e-9);
  return { start, step, charges };
}

// ── age ─────────────────────────────────────────────────────────────────────
// Powder makers revise data (new lots, reformulations); old reads deserve a recheck.
export function isStale(e: PublishedLoad, now = Date.now()): boolean {
  const t = Date.parse(e.checked_on || '');
  return !Number.isFinite(t) || now - t > 2 * 365 * 24 * 3600 * 1000;
}

// ── sources ─────────────────────────────────────────────────────────────────
export type DataLink = { key: string; label: string; sub: string; url: string };

export const SOURCES: DataLink[] = [
  { key: 'hodgdon', label: 'Hodgdon Reloading Data Center', sub: 'Hodgdon, IMR and Winchester powders · free', url: 'https://hodgdonreloading.com/rldc/' },
  { key: 'alliant', label: 'Alliant Powder', sub: 'Reloder and Power Pro powders · free reloader’s guide', url: 'https://www.alliantpowder.com/' },
  { key: 'vihtavuori', label: 'Vihtavuori rifle data', sub: 'N100 and N500 series · free', url: 'https://vihtavuori.com/reloading-data/rifle-reloading' },
  { key: 'sierra', label: 'Sierra load data', sub: 'Free by cartridge, including 22 and 25 Creedmoor', url: 'https://sierrabullets.com/load-data/' },
  { key: 'hornady', label: 'Hornady load data', sub: 'Hornady Handbook and app (paid)', url: 'https://www.hornady.com/support/load-data' },
];

// Sierra's per-cartridge data sheets that are known to exist
const SIERRA: Record<string, string> = {
  '6.5creedmoor': 'https://sierrabullets.com/content/load-data/rifle/264-6.5mm/6.5-Creedmoor.pdf',
  '6creedmoor': 'https://sierrabullets.com/content/load-data/rifle/243-6mm/6mm-Creedmoor.pdf',
  '25creedmoor': 'https://sierrabullets.com/content/load-data/rifle/257/25-Creedmoor.pdf',
  '22creedmoor': 'https://sierrabullets.com/content/load-data/rifle/224/22-creedmoor.pdf',
  '6.5prc': 'https://sierrabullets.com/content/load-data/rifle/264-6.5mm/6.5-PRC.pdf',
};

export function powderMaker(powder?: string | null): 'hodgdon' | 'alliant' | 'vihtavuori' | null {
  const p = (powder || '').toLowerCase();
  if (/vihtavuori|\bvv\b|\bn1\d\d\b|\bn5\d\d\b|20n29|24n41/.test(p)) return 'vihtavuori';
  if (/alliant|reload|reloder|\brl[\s-]?\d|power ?pro|ar-?comp/.test(p)) return 'alliant';
  if (/hodgdon|\bimr\b|winchester|staball|varget|superformance|leverevolution|retumbo|\bcfe\b|benchmark|bl-?c|\bh\s?\d{3,4}|h4831|h4350|h50bmg|\bw\d{3}\b/.test(p)) return 'hodgdon';
  return null;
}

// The places worth looking for this combination, most specific first.
export function lookupLinks(powder?: string | null, bullet?: string | null, cartridge?: string | null): DataLink[] {
  const out: DataLink[] = [];
  const add = (l?: DataLink) => { if (l && !out.some(x => x.url === l.url)) out.push(l); };
  const maker = powderMaker(powder);
  if (maker) add(SOURCES.find(s => s.key === maker));
  const sheet = SIERRA[cartKey(cartridge)];
  if (sheet) add({ key: 'sierra-sheet', label: `Sierra: ${parseCartridge(cartridge)?.label ?? cartridge} data`, sub: 'Free PDF from Sierra’s manual', url: sheet });
  const bm = bulletKey(bullet).maker;
  if (bm === 'hornady') add(SOURCES.find(s => s.key === 'hornady'));
  if (bm === 'sierra' && !sheet) add(SOURCES.find(s => s.key === 'sierra'));
  for (const s of SOURCES) add(s);
  return out;
}

export const MIGRATION_LOAD_DATA = 'Run supabase-migration-load-data.sql in the Supabase SQL editor, then try again.';
export const isMissingTable = (msg?: string) => /load_data|relation|schema cache|does not exist/i.test(msg || '');

export const sourceLabel = (e: PublishedLoad) => [e.source, e.page].filter(Boolean).join(', ') || 'Source not given';
