/**
 * Reads one photo for `photos:check`. Every measure is one the app has: how Ask reads blur, light and color, how Crop's Auto
 * reads what is level, how a project reads a product that is cut off, how the shop check knows a poster.
 */
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { measureConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';
import { castNobodyNamed } from '@/lib/automation/agent/creativePartner/colorOfLight';
import { enhancePhoto } from '@/lib/automation/agent/creativePartner/unnamedFaults';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { isWordsAndPictures, wordsOnGround } from '@/lib/marketplace/wordsAndPictures';
import { readPhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { mean, photoLines, proposeSureStraightenFromLines, SURE_STRAIGHTEN_SAMPLE_EDGE, total, type PhotoLine } from '@/tools/sureStraighten';
import { chooseParts, SMALL_EDGE } from '@/ui/canvas/pixelOps/photoSoftnessParts';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { batchRead } from './batchJournal';
import { hash } from './identity';
import { findSubject } from './oneShapeSubject';
import { decodeSourceSrgbOrRaw } from './rawSource';

type Pixels = { readonly width: number; readonly height: number; readonly data: Uint8Array };
/** The long side at which a photo is judged for blur: a shop shows no more, and 24 megapixels are never sharp to the pixel. */
const SHOWN = 1600;
/** Side of the tiny gray copy by which the same photo is known again. */
const PRINT = 16;
const THUMB = 400;

const DEGREES = 180 / Math.PI;

function part({ data, width }: Pixels, { h, w, x, y }: { x: number; y: number; w: number; h: number }) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let row = 0; row < h; row += 1) out.set(data.subarray(((y + row) * width + x) * 4, ((y + row) * width + x + w) * 4), row * w * 4);
  return { width: w, height: h, data: out };
}

/** Mean gray of a grid over the photo, whatever its size or shape. */
function printOf({ data, height, width }: Pixels): number[] {
  const sums = new Float64Array(PRINT * PRINT), counts = new Uint32Array(PRINT * PRINT);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const cell = Math.floor(y * PRINT / height) * PRINT + Math.floor(x * PRINT / width), i = (y * width + x) * 4;
    sums[cell]! += 0.299 * data[i]! + 0.587 * data[i + 1]! + 0.114 * data[i + 2]!; counts[cell]! += 1;
  }
  return Array.from(sums, (sum, i) => Math.round(sum / Math.max(1, counts[i]!)));
}

/**
 * How far most of the straight lines lean together, in degrees, positive clockwise: enough to ask a person, not to turn the
 * photo. A mat, a towel or a box seen from its side does the same. Null when they do not agree.
 */
export function leanOfMost({ level, upright }: { readonly level: readonly PhotoLine[]; readonly upright: readonly PhotoLine[] }): number | null {
  const all = [...level, ...upright].filter(({ seen }) => seen > 0.3), whole = total(all);
  let best: PhotoLine[] = [];
  for (const { lean } of all) {
    const group = all.filter((line) => Math.abs(line.lean - lean) * DEGREES <= 0.6);
    if (total(group) > total(best)) best = group;
  }
  const seen = total(best), share = seen / whole, right = best.some((line) => line.crosses && level.includes(line));
  const agree = best.length >= 3 && (seen >= 2 && share >= 0.6 || seen >= 1.2 && share >= 0.8 || seen >= 4 && share >= 0.5) || right && share >= 0.9;
  return agree ? mean(best) * DEGREES : null;
}

/** Rows of words on the photo's own ground, read in nine parts so that small print counts; and the share of the photo that is one flat tone. */
function printedPage(photo: Pixels): { rows: number; flat: number } {
  const w = Math.floor(photo.width / 3), h = Math.floor(photo.height / 3), tones = new Uint32Array(262);
  let rows = 0, most = 0;
  for (let i = 0; i < 9; i += 1) { const { data, height, width } = part(photo, { x: i % 3 * w, y: Math.floor(i / 3) * h, w, h }); rows += wordsOnGround({ width, height, data: new Uint8Array(data.buffer) }).rows; }
  for (let i = 0; i < photo.data.length; i += 4) tones[3 + Math.round(0.299 * photo.data[i]! + 0.587 * photo.data[i + 1]! + 0.114 * photo.data[i + 2]!)]! += 1;
  for (let at = 3; at < 259; at += 1) most = Math.max(most, tones.subarray(at - 3, at + 4).reduce((sum, count) => sum + count, 0));
  return { rows, flat: most / (photo.width * photo.height) };
}

export type PhotoMeasures = ReturnType<typeof measurePixels>;
export function measurePixels(photo: Pixels) {
  const shown = downsamplePixelBuffer(photo, SHOWN), fine = downsamplePixelBuffer(shown, 640), coarse = downsamplePixelBuffer(fine, 320), small = downsamplePixelBuffer(shown, SMALL_EDGE);
  const whole = { width: small.width, height: small.height }, stats = withExposureEvidence(analysePhotoStatistics(small.data, undefined, whole), small.data, undefined, whole)!;
  const { spread, strongest } = chooseParts(shown, small), sample = downsamplePixelBuffer(shown, SURE_STRAIGHTEN_SAMPLE_EDGE), lines = photoLines(sample);
  const { cropped, kind } = measureConsistencyPhoto(fine, coarse, photo.width, photo.height), subject = findSubject({ width: fine.width, height: fine.height, rgba: fine.data });
  const { blur, sharpness } = readPhotoSoftness(strongest.map((one) => part(shown, one)), spread.map((one) => part(shown, one)));
  const sure = proposeSureStraightenFromLines(lines, sample), cures = enhancePhoto(stats, 'all'), light = cures.find((cure) => cure.kind === 'exposure');
  return {
    width: photo.width, height: photo.height, shown: Math.max(shown.width, shown.height),
    sharpness, blur: typeof blur === 'string' ? blur : blur.blur,
    /** How far it leans, positive clockwise: `sure` may be turned back without a person looking. */
    lean: sure ? { degrees: -sure.angle * DEGREES, sure: true } : { degrees: leanOfMost(lines), sure: false },
    /** Light that is missing, in thousandths of a stop. */
    missing: light && 'exposureMilliEv' in light ? light.exposureMilliEv : 0,
    tooLight: cures.some((cure) => cure.kind === 'curves') && stats.highlightChannel >= 0.99, cutOffShare: stats.faultEvidence!.cutOffShare, onWhite: stats.standsOnWhite === true,
    cast: castNobodyNamed(stats), plain: kind === 'plain', cutout: kind === 'cutout',
    /** On a plain backdrop, whether the thing runs out of the photo: `subject` is null where one-shape finds no plain backdrop. */
    cropped, touches: subject && subject.touches,
    poster: isWordsAndPictures(fine), page: { ...printedPage(downsamplePixelBuffer(shown, 1500)), color: stats.meanChroma ?? 1 }, print: printOf(coarse),
  };
}

/** What the photo worker does: reads one photo and gives a small picture of it for the sheet. */
export async function checkPhoto({ source }: { readonly source: string }) {
  const bytes = await batchRead(source), sha256 = hash(bytes), decoded = await decodeSourceSrgbOrRaw(bytes);
  if (!decoded.ok) return { sha256, unread: decoded.reason };
  const { height, rgba, width } = decoded.source, photo = { width, height, data: rgba }, small = downsamplePixelBuffer(downsamplePixelBuffer(photo, SHOWN), THUMB);
  return { sha256, measures: measurePixels(photo), thumb: encodeOutput(small.data, small.width, small.height, 'jpeg', 85).bytes };
}
