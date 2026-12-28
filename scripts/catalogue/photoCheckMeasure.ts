/**
 * Reads one photo for `photos:check`. Every measure is one the app has: how Ask reads blur, light and color, how Crop's Auto
 * reads what is level, how a project reads a product that is cut off, how the shop check knows a poster, and the object model
 * of `method` for what is cut off in front of a scene.
 */
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { measureConsistencyPhoto } from '@/lib/automation/agent/creativePartner/photoSet/consistencyMeasurement';
import { castNobodyNamed } from '@/lib/automation/agent/creativePartner/colorOfLight';
import { enhancePhoto } from '@/lib/automation/agent/creativePartner/unnamedFaults';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';
import { encodeWebpLossless } from '@/lib/export/webpLossless';
import { isWordsAndPictures, wordsOnGround } from '@/lib/marketplace/wordsAndPictures';
import { readPhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { chooseParts, SMALL_EDGE } from '@/lib/pixelOps/photoSoftnessSquares';
import { objectModelDecisiveness } from '@/lib/segmentation/localObjectSubject';
import { isAliveAlone } from '@/lib/segmentation/thingOrPerson';
import { areaAverageAlpha } from '@/lib/selection/areaAverage';
import { mean, photoLines, proposeSureStraightenFromLines, SURE_STRAIGHTEN_SAMPLE_EDGE, total, type PhotoLine } from '@/tools/sureStraighten';
import { sniffFormat } from '../marketplaceBatch/decode';
import { encodeOutput } from '../marketplaceBatch/exportImage';
import { openLocalObjectModel } from '../marketplaceBatch/localObjectModel';
import { batchRead } from './batchJournal';
import { hash } from './identity';
import { findSubject } from './oneShapeSubject';
import { turnPhoto } from './photoStraighten';
import { decodeSourceSrgbOrRaw } from './rawSource';
import { flattenStraightAlphaOverColor, hasTransparency } from './sourceAlpha';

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

/** Upright lines that lean along: this much of the photo's shorter side, within so many degrees. And no camera is held more askew than this. */
const ALONG_SIDE = 0.25, ALONG_WITHIN = 1, MOST_ASKEW = 7.5;
/**
 * How far the photo leans, positive clockwise. `sure`: it may be turned back without a person looking. Crop's Auto is asked
 * first; it also takes a skirting board that runs away from the camera, which only its upright lines give away.
 */
function leanOf(sample: Pixels): { readonly degrees: number | null; readonly sure: boolean } {
  const lines = photoLines(sample), found = proposeSureStraightenFromLines(lines, sample);
  if (!found) return { degrees: leanOfMost(lines), sure: false };
  const degrees = -found.angle * DEGREES;
  return { degrees, sure: Math.abs(degrees) <= MOST_ASKEW && total(lines.upright.filter(({ lean }) => Math.abs(lean * DEGREES - degrees) < ALONG_WITHIN)) > ALONG_SIDE };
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

/** From this share of an edge on, what runs along it is the thing and not its rim; and how decided the outline must be. */
const RUNS_ALONG = 0.05, DECIDED = 0.7;
let models: ReturnType<typeof openLocalObjectModel> | undefined;
/**
 * Whether the main thing runs out of the photo, in front of any background: 155 shop photos gave 9, each with something at the edge. People and
 * animals are left out, a portrait ends at the edge. Null where the model draws nothing it is sure of.
 */
async function runsOut({ data, height, width }: Pixels): Promise<boolean | null> {
  models ??= openLocalObjectModel();
  const { alpha, width: side } = await models.segmentObject({ width, height, rgba: data });
  if (!alpha.some((value) => value >= 128) || objectModelDecisiveness(alpha) < DECIDED) return null;
  // The outermost lines of the plane are unsure of themselves; three further in they are not.
  const along = (at: (k: number) => number) => { let longest = 0, now = 0; for (let k = 0; k < side; k += 1) { now = alpha[at(k)]! >= 128 ? now + 1 : 0; longest = Math.max(longest, now); } return longest / side; };
  if (Math.max(along((k) => k * side + 3), along((k) => k * side + side - 4), along((k) => 3 * side + k), along((k) => (side - 4) * side + k)) < RUNS_ALONG) return false;
  return !await isAliveAlone({ width, height, rgba: data }, areaAverageAlpha(alpha, side, side, width, height), models.segmentPeople, models.readBodyShare!);
}

export type PhotoMeasures = ReturnType<typeof measurePixels> & { /** Whether the object model sees the thing run out of the photo; null: not asked, or not sure. */ readonly runsOut?: boolean | null };
export function measurePixels(photo: Pixels) {
  // What lies hidden under clear pixels is nobody's fault: the photo is read as it is seen on white.
  const shown = downsamplePixelBuffer(photo, SHOWN), seen = hasTransparency(shown.data) ? { ...shown, data: flattenStraightAlphaOverColor(shown.data, [255, 255, 255]) } : shown;
  const fine = downsamplePixelBuffer(shown, 640), coarse = downsamplePixelBuffer(fine, 320), small = downsamplePixelBuffer(seen, SMALL_EDGE), fineSeen = downsamplePixelBuffer(seen, 640);
  const whole = { width: small.width, height: small.height }, stats = withExposureEvidence(analysePhotoStatistics(small.data, undefined, whole), small.data, undefined, whole)!;
  const { spread, strongest } = chooseParts(seen, small);
  const { cropped, kind } = measureConsistencyPhoto(fine, coarse, photo.width, photo.height), subject = findSubject({ width: fine.width, height: fine.height, rgba: fine.data });
  const { blur, sharpness } = readPhotoSoftness(strongest.map((one) => part(seen, one)), spread.map((one) => part(seen, one)));
  const cures = enhancePhoto(stats, 'all'), light = cures.find((cure) => cure.kind === 'exposure');
  return {
    width: photo.width, height: photo.height, shown: Math.max(shown.width, shown.height),
    sharpness, blur: typeof blur === 'string' ? blur : blur.blur,
    lean: leanOf(downsamplePixelBuffer(seen, SURE_STRAIGHTEN_SAMPLE_EDGE)),
    /** Light that is missing, in thousandths of a stop. */
    missing: light && 'exposureMilliEv' in light ? light.exposureMilliEv : 0,
    tooLight: cures.some((cure) => cure.kind === 'curves') && stats.highlightChannel >= 0.99, cutOffShare: stats.faultEvidence!.cutOffShare, onWhite: stats.standsOnWhite === true,
    cast: castNobodyNamed(stats), plain: kind === 'plain', cutout: kind === 'cutout',
    /** On a plain backdrop, whether the thing runs out of the photo: `subject` is null where one-shape finds no plain backdrop. */
    cropped, touches: subject && subject.touches,
    poster: isWordsAndPictures(fineSeen), page: { ...printedPage(downsamplePixelBuffer(seen, 1500)), color: stats.meanChroma ?? 1 }, print: printOf(coarse),
  };
}

export interface PhotoCheckWork { readonly source: string; /** The object model is there. */ readonly model: boolean; /** Turn it by so much and give the picture back, instead of reading it. */ readonly turn?: number }
export interface PhotoRead { readonly sha256: string; readonly unread?: string; readonly measures?: PhotoMeasures; readonly thumb?: Uint8Array; readonly made?: Uint8Array; readonly size?: { readonly width: number; readonly height: number } }
const small = (photo: Pixels) => { const { data, height, width } = downsamplePixelBuffer(downsamplePixelBuffer(photo, SHOWN), THUMB), onWhite = flattenStraightAlphaOverColor(data, [255, 255, 255]); return encodeOutput(onWhite, width, height, 'jpeg', 85).bytes; };

/** What the photo worker does: reads one photo, or turns it, and gives a small picture of it for the sheet. */
export async function checkPhoto({ model, source, turn }: PhotoCheckWork): Promise<PhotoRead> {
  const bytes = await batchRead(source), sha256 = hash(bytes), decoded = await decodeSourceSrgbOrRaw(bytes);
  if (!decoded.ok) return { sha256, unread: decoded.reason };
  const { height, rgba, width } = decoded.source, photo = { width, height, data: rgba };
  if (turn !== undefined) {
    const turned = turnPhoto(photo, turn), format = sniffFormat(bytes);
    const made = format === 'webp' ? encodeWebpLossless(turned) : encodeOutput(turned.data, turned.width, turned.height, format === 'png' ? 'png' : 'jpeg', 95).bytes;
    return { sha256, made, size: { width: turned.width, height: turned.height }, thumb: small(turned) };
  }
  const measures: PhotoMeasures = measurePixels(photo), shown = downsamplePixelBuffer(photo, SHOWN);
  // A plain backdrop with nothing at the edge has answered already.
  const ask = model && !measures.cutout && measures.touches !== false, runs = ask ? await runsOut({ ...shown, data: flattenStraightAlphaOverColor(shown.data, [255, 255, 255]) }) : null;
  return { sha256, measures: { ...measures, runsOut: runs }, thumb: small(photo) };
}
