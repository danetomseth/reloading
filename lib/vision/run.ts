// Runs a target photo through the analysis: native code resizes and crops
// (fast), JavaScript decodes the small JPEGs and measures. Two passes: a
// whole-photo look to find the grid and the groups, then a sharp close-up of
// the chosen group.
import { Photo, cropPhoto, preparePhoto, readBytes } from '../photos';
import type { RGBA } from './core';
import { Fail, GroupResult, Overview, analyzeGroup, analyzeOverview, cropRect, failed, groupHint } from './target';

type Decoded = { width: number; height: number; data: Uint8Array };
type DecodeFn = (jpeg: Uint8Array, opts: { useTArray: true; formatAsRGBA?: boolean; maxResolutionInMP?: number; maxMemoryUsageInMB?: number }) => Decoded;
// the decoder alone (the package index also pulls in the encoder)
const decodeJpeg: DecodeFn = require('jpeg-js/lib/decoder');

const WORK_SIDE = 3000;     // upright working copy of the photo
const OVERVIEW_SIDE = 900;  // first look
const CROP_PPI = 120;       // close-up resolution, pixels per inch of target
const CROP_MAX = 1100;

export async function loadImage(uri: string): Promise<RGBA> {
  const bytes = await readBytes(uri);
  const r = decodeJpeg(bytes, { useTArray: true, formatAsRGBA: true, maxResolutionInMP: 16, maxMemoryUsageInMB: 256 });
  return { width: r.width, height: r.height, data: r.data };
}

// let the screen draw the latest progress before the next long step
const frame = () => new Promise<void>(r => setTimeout(r, 40));

export type PhotoSession = { work: Photo; ov: Photo; overview: Overview; shots: number; holeDiaIn: number };
export type Measured = { crop: Photo; result: GroupResult; group: number };

export async function startPhoto(uri: string, shots: number, holeDiaIn: number, step: (s: string) => void): Promise<PhotoSession | Fail> {
  step('Preparing the photo');
  await frame();
  const work = await preparePhoto(uri, WORK_SIDE, 0.95);
  const ov = await preparePhoto(work.uri, OVERVIEW_SIDE, 0.9);
  step('Finding the grid and holes');
  await frame();
  const overview = analyzeOverview(await loadImage(ov.uri), shots, holeDiaIn);
  if (failed(overview)) return overview;
  if (!overview.groups.length) return { error: 'holes' };
  return { work, ov, overview, shots, holeDiaIn };
}

export async function measureGroup(s: PhotoSession, gi: number, step: (s: string) => void): Promise<Measured | Fail> {
  const g = s.overview.groups[gi];
  const r = cropRect(s.overview, g), hint = groupHint(s.overview, g);
  const k = s.work.width / s.ov.width;            // overview → working-copy pixels
  const rect = {
    x: Math.max(0, Math.floor(r.x0 * k)), y: Math.max(0, Math.floor(r.y0 * k)),
    width: 0, height: 0,
  };
  rect.width = Math.min(s.work.width - rect.x, Math.ceil((r.x1 - r.x0) * k));
  rect.height = Math.min(s.work.height - rect.y, Math.ceil((r.y1 - r.y0) * k));
  const scale = Math.min(1, CROP_PPI / (hint.pxPerIn * k), CROP_MAX / Math.max(rect.width, rect.height));
  step('Measuring the group');
  await frame();
  const crop = await cropPhoto(s.work.uri, rect, rect.width * scale);
  const sx = crop.width / rect.width, sy = crop.height / rect.height;
  const toCrop = (x: number, y: number) => ({ x: (x * k - rect.x) * sx, y: (y * k - rect.y) * sy });
  const f0 = toCrop(g.x0, g.y0), f1 = toCrop(g.x1 + 1, g.y1 + 1);
  const result = analyzeGroup(await loadImage(crop.uri), {
    shots: s.shots, holeDiaIn: s.holeDiaIn, phiX: hint.phiX, phiY: hint.phiY,
    pxPerIn: hint.pxPerIn * k * sx, focus: { x0: f0.x, y0: f0.y, x1: f1.x, y1: f1.y },
  });
  if (failed(result)) return result;
  return { crop, result, group: gi };
}
