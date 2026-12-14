/**
 * The role atlas of one recorded step (plan rec-automate, rec-wire follow-up 4): which parts of the photo are the
 * product, the background and the whole frame, read from the pixels of the document just before the step. On
 * device and pure; no model. A photo without a light, even backdrop gets the whole frame only, so role rules stay
 * off there and selection, canvas and text rules still work.
 *
 * One judge (rec-onejudge): "the product" is the dominant blob(s) of what is not backdrop, under the blob rules of
 * `countSubjectProducts` (a caption band, a crumb or dust is not the product), and Try on and the per-photo runner
 * admit it with the role method's own subject test (`recordedAdmitSubjectV1`), so all three hold the same photos.
 */

import { analyseLightBackground, lightBackgroundSubjectMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import type { PartAtlas, PartRef, PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';
import { countSubjectProducts, SUBJECT_COMPONENT_LIMITS, type SubjectProductsV1 } from '@/lib/automation/generalImage/roleProgram';

export interface RecordedRoleMaskV1 {
  /** A part id `partToSymbolicRole` understands: 'subject', 'backdrop', 'whole-photo', … */
  readonly id: string;
  /** One byte per pixel, 0..255, `width × height`. */
  readonly alpha: Uint8Array;
  readonly reliable: boolean;
}

export interface RecordedRoleSampleV1 {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

/** The same bytes as a Uint8Array, without a copy (a Uint8ClampedArray shares its buffer). */
export function recordedBytesOfV1(data: Uint8Array | Uint8ClampedArray): Uint8Array {
  return data instanceof Uint8Array ? data : new Uint8Array(data.buffer, data.byteOffset, data.length);
}

function crop(alpha: Uint8Array, width: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(Math.max(0, roi.width) * Math.max(0, roi.height));
  for (let y = 0; y < roi.height; y += 1) {
    const start = (roi.y + y) * width + roi.x;
    out.set(alpha.subarray(start, start + roi.width), y * roi.width);
  }
  return out;
}

interface LazyRoleMask { readonly id: string; readonly reliable: boolean; readonly alpha: () => Uint8Array }

/** A read-only atlas over masks made on first use (and kept); working and native grids are the same size. */
function lazyRoleAtlas(width: number, height: number, entries: readonly LazyRoleMask[]): PartAtlas {
  const byId = new Map(entries.map((part) => [part.id, part]));
  const made = new Map<string, Uint8Array>();
  const alphaOf = (part: LazyRoleMask) => {
    let alpha = made.get(part.id);
    if (!alpha) { alpha = part.alpha(); made.set(part.id, alpha); }
    return alpha;
  };
  const find = (ref: PartRef) => ('part' in ref ? byId.get(ref.part) : undefined);
  const size = Object.freeze({ width, height });
  return Object.freeze({
    workingSize: size,
    nativeSize: size,
    getMask(ref: PartRef, _grid: unknown, roi?: PixelRect) {
      const part = find(ref);
      if (!part) return null;
      return roi ? crop(alphaOf(part), width, roi) : alphaOf(part);
    },
    isReliable: (ref: PartRef) => find(ref)?.reliable ?? false,
    listPicks: () => [],
    listParts: () => [...byId.keys()],
  });
}

/** A read-only atlas over already-computed masks; working and native grids are the same size. */
export function recordedRoleAtlasFromMasksV1(width: number, height: number, parts: readonly RecordedRoleMaskV1[]): PartAtlas {
  return lazyRoleAtlas(width, height, parts.filter((part) => part.alpha.length === width * height)
    .map((part) => ({ id: part.id, reliable: part.reliable, alpha: () => part.alpha })));
}

/** The whole frame alone, its mask made only when something reads it (a canvas-only automation needs no role search). */
export function recordedWholePhotoAtlasV1(width: number, height: number): PartAtlas {
  return lazyRoleAtlas(width, height, [{ id: 'whole-photo', reliable: true, alpha: () => new Uint8Array(width * height).fill(255) }]);
}

interface SubjectBlob { area: number; x0: number; x1: number; y0: number; y1: number }

/**
 * The product within a not-backdrop mask: the blob(s) `countSubjectProducts` would count, on its lattice and with its
 * bridge (a shadow, cap or saucer within the bridge stays with the product), weighed in its substantial cells. Specks
 * and dust are dropped, as is a blob under `minLargestShare` of the largest (a crumb, a line of caption glyphs) and a
 * caption banner smaller than the product, in a top or bottom band apart from it (the counter's caption rule). Returns `alpha` itself when nothing is dropped, so a plain photo's
 * mask is unchanged to the byte.
 */
export function recordedDominantSubjectV1(alpha: Uint8Array, width: number, height: number): Uint8Array {
  const { grid, bridgeShortSide, minLargestShare, substantialCells } = SUBJECT_COMPONENT_LIMITS;
  if (width <= 0 || height <= 0 || alpha.length !== width * height) return alpha;
  const cells = grid * grid;
  const cellX = new Int32Array(width);
  for (let x = 0; x < width; x++) cellX[x] = Math.min(grid - 1, Math.floor((x * grid) / width));
  const cellRow = (y: number) => Math.min(grid - 1, Math.floor((y * grid) / height)) * grid;
  // As `countSubjectProducts`: a cell WEIGHS 1 only when it holds a pixel of an 8-connected pixel component (runs
  // joined 8-connected or a knight's move apart) spanning `substantialCells` cell sides. Unlike the counter, a speck
  // or dust clump is dropped outright: it neither weighs, nor bridges, nor stays in the product.
  const runX0: number[] = [], runX1: number[] = [], runRow: number[] = [], rowOf: number[] = [], up: number[] = [];
  const boxX0: number[] = [], boxX1: number[] = [], boxY0: number[] = [], boxY1: number[] = [];
  const root = (i: number): number => {
    while (up[i] !== i) { up[i] = up[up[i]!]!; i = up[i]!; }
    return i;
  };
  const join = (q: number, id: number) => {
    const a = root(q), b = root(id);
    if (a === b) return;
    up[b] = a;
    boxX0[a] = Math.min(boxX0[a]!, boxX0[b]!); boxX1[a] = Math.max(boxX1[a]!, boxX1[b]!);
    boxY0[a] = Math.min(boxY0[a]!, boxY0[b]!); boxY1[a] = Math.max(boxY1[a]!, boxY1[b]!);
  };
  let above2 = 0, above = 0, aboveEnd = 0;
  for (let y = 0; y < height; y++) {
    const row = cellRow(y), base = y * width, rowStart = runX0.length;
    let p = above, p2 = above2;
    for (let x = 0; x < width; x++) {
      if (alpha[base + x]! <= 127) continue;
      const x0 = x;
      while (x + 1 < width && alpha[base + x + 1]! > 127) x++;
      const id = runX0.length;
      runX0.push(x0); runX1.push(x); runRow.push(row); rowOf.push(y); up.push(id);
      boxX0.push(x0); boxX1.push(x); boxY0.push(y); boxY1.push(y);
      while (p < aboveEnd && runX1[p]! < x0 - 2) p++;
      for (let q = p; q < aboveEnd && runX0[q]! <= x + 2; q++) join(q, id);
      while (p2 < above && runX1[p2]! < x0 - 1) p2++;
      for (let q = p2; q < above && runX0[q]! <= x + 1; q++) join(q, id);
    }
    above2 = above; above = rowStart; aboveEnd = runX0.length;
  }
  if (runX0.length === 0) return alpha;
  const minSpan = Math.max(2, (substantialCells * Math.min(width, height)) / grid);
  const weight = new Uint8Array(cells);
  const speck = new Uint8Array(runX0.length);
  let specks = 0;
  for (let i = 0; i < runX0.length; i++) {
    const r = root(i);
    if (Math.max(boxX1[r]! - boxX0[r]!, boxY1[r]! - boxY0[r]!) + 1 >= minSpan) weight.fill(1, runRow[i]! + cellX[runX0[i]!]!, runRow[i]! + cellX[runX1[i]!]! + 1);
    else { speck[i] = 1; specks += 1; }
  }
  // Only specks: nothing to choose between.
  if (specks === runX0.length) return alpha;
  const halfBridge = (bridgeShortSide * Math.min(width, height)) / 2;
  const rx = Math.max(1, Math.round((halfBridge * grid) / width));
  const ry = Math.max(1, Math.round((halfBridge * grid) / height));
  const grown = new Uint8Array(cells);
  for (let y = 0; y < grid; y++) {
    for (let x = 0; x < grid; x++) {
      // Specks and dust are never the product and never join it: only substantial cells grow and connect.
      if (!weight[y * grid + x]) continue;
      for (let yy = Math.max(0, y - ry); yy <= Math.min(grid - 1, y + ry); yy++) {
        grown.fill(1, yy * grid + Math.max(0, x - rx), yy * grid + Math.min(grid - 1, x + rx) + 1);
      }
    }
  }
  const label = new Int32Array(cells);
  const blobs: SubjectBlob[] = [];
  const stack: number[] = [];
  for (let start = 0; start < cells; start++) {
    if (!grown[start] || label[start]) continue;
    const blob: SubjectBlob = { area: 0, x0: grid, x1: -1, y0: grid, y1: -1 };
    blobs.push(blob);
    label[start] = blobs.length;
    stack.push(start);
    while (stack.length > 0) {
      const index = stack.pop()!;
      const x = index % grid, y = (index - x) / grid;
      if (weight[index]) {
        blob.area += 1;
        blob.x0 = Math.min(blob.x0, x); blob.x1 = Math.max(blob.x1, x);
        blob.y0 = Math.min(blob.y0, y); blob.y1 = Math.max(blob.y1, y);
      }
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx, yy = y + dy;
          if (xx < 0 || yy < 0 || xx >= grid || yy >= grid) continue;
          const n = yy * grid + xx;
          if (grown[n] && !label[n]) { label[n] = blobs.length; stack.push(n); }
        }
      }
    }
  }
  if (blobs.length <= 1 && specks === 0) return alpha;
  // The caption banner rule of `countSubjectProducts`: centred, near full width, short, in a top or bottom band.
  const isCaption = (b: SubjectBlob) => {
    const bw = b.x1 - b.x0 + 1, bh = b.y1 - b.y0 + 1;
    const inMarginBand = (b.y1 + 1) / grid <= 0.22 || b.y0 / grid >= 0.78;
    const wideBanner = bw / grid >= 0.65 && Math.abs((b.x0 + b.x1 + 1) / (2 * grid) - 0.5) <= 0.1;
    return b.area > 0 && inMarginBand && wideBanner && bh / grid <= 0.135 && bw * width >= 2.5 * bh * height;
  };
  // In `countSubjectProducts`' order: a caption banner apart from the substantial products (in its own band,
  // under or over one of them) is dropped first; then every blob under `minLargestShare` of the largest (a crumb,
  // dust, a line of small glyphs) is dropped.
  const nonCaption = blobs.filter((b) => b.area > 0 && !isCaption(b));
  const largestNonCaption = Math.max(0, ...nonCaption.map((b) => b.area));
  const major = nonCaption.filter((b) => b.area >= minLargestShare * largestNonCaption);
  // A caption is smaller than the product it labels: a wide product in a bottom band is never dropped for a crumb.
  const droppedCaption = (b: SubjectBlob) => isCaption(b) && b.area < largestNonCaption && major.length > 0
    && major.every((o) => b.y1 < o.y0 || b.y0 > o.y1) && major.some((o) => Math.min(b.x1, o.x1) >= Math.max(b.x0, o.x0));
  const largest = Math.max(0, ...blobs.filter((b) => !droppedCaption(b)).map((b) => b.area));
  const keep = blobs.map((b) => !droppedCaption(b) && b.area >= minLargestShare * largest);
  if (specks === 0 && keep.every(Boolean)) return alpha;
  const out = alpha.slice();
  // Specks go; then every pixel in a dropped blob's cells (soft edges included).
  for (let i = 0; i < runX0.length; i++) {
    if (!speck[i]) continue;
    const base = rowOf[i]! * width;
    out.fill(0, base + runX0[i]!, base + runX1[i]! + 1);
  }
  for (let y = 0; y < height; y++) {
    const row = cellRow(y), base = y * width;
    for (let x = 0; x < width; x++) {
      const id = label[row + cellX[x]!]!;
      if (id > 0 && !keep[id - 1] && out[base + x]! > 0) out[base + x] = 0;
    }
  }
  return out;
}

/** The not-backdrop mask of a light-backdrop photo, before the product is taken from it; null without such a backdrop. */
function notBackdropMask(sample: RecordedRoleSampleV1): Uint8Array | null {
  const reference = analyseLightBackground(sample);
  if (!reference) return null;
  const mask = lightBackgroundSubjectMask(sample, reference).alpha;
  let covered = 0;
  for (const value of mask) if (value >= 128) covered += 1;
  // Nothing (or everything) left after the flood is not a product on a backdrop.
  return covered > 0 && covered < mask.length ? mask : null;
}

/**
 * The not-backdrop mask the recorded judge reads (rec-bgrecord): the light flood's when it finds a backdrop (so a
 * near-white photo is judged as before), else the editor's plain-backdrop detector's (`recordedPlainBackdropSubjectV1`,
 * the mask `recordedRoleAtlasV1` builds its product and background from), so a clean grey or beige shot is judged on
 * the product Try on found. Null when neither finds a backdrop.
 */
async function judgedNotBackdropMask(sample: RecordedRoleSampleV1): Promise<Uint8Array | null> {
  const light = notBackdropMask(sample);
  if (light) return light;
  // Loaded on use: recordedBackdrop imports this module, so the edge back is dynamic only (no evaluation cycle).
  const { recordedPlainBackdropSubjectV1 } = await import('./recordedBackdrop');
  return recordedPlainBackdropSubjectV1(sample);
}

/** Whole frame always; product and background when the photo has a light, even backdrop around the product. */
export function recordedRoleAtlasFromPixelsV1(sample: RecordedRoleSampleV1): PartAtlas {
  const { width, height } = sample;
  const parts: LazyRoleMask[] = [{ id: 'whole-photo', reliable: true, alpha: () => new Uint8Array(width * height).fill(255) }];
  const notBackdrop = notBackdropMask(sample);
  if (notBackdrop) {
    parts.push({ id: 'subject', reliable: true, alpha: () => recordedDominantSubjectV1(notBackdrop, width, height) });
    // The backdrop stays the flood's own: a caption or crumb is neither product nor backdrop to a role step.
    parts.push({ id: 'backdrop', reliable: true, alpha: () => {
      const out = new Uint8Array(notBackdrop.length);
      for (let i = 0; i < out.length; i++) out[i] = 255 - notBackdrop[i]!;
      return out;
    } });
  }
  return lazyRoleAtlas(width, height, parts);
}

/**
 * The size of the frame Try on judges on: the run's own analysis frame. The run judges the photo itself, and the
 * catalogue analyses a photo over `maxPixels` at a 1024 px long edge, so Try on keeps the photo's own size up to
 * `maxPixels` and goes to a 1024 px long edge above it.
 */
export function recordedJudgeFrameSizeV1(width: number, height: number): Readonly<{ width: number; height: number }> {
  if (width * height <= GENERAL_IMAGE_LIMITS.maxPixels) return { width, height };
  const scale = 1024 / Math.max(width, height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/**
 * The judge frame of a photo, for the per-photo runner: the photo itself up to `maxPixels` (returned as is, so those
 * outputs stay byte-identical), else a box-filtered copy at `recordedJudgeFrameSizeV1`. Try on's judge frame has the
 * same size, so both find, count and bind the product on the same frame.
 */
export function recordedJudgeFrameV1(photo: RecordedRoleSampleV1): RecordedRoleSampleV1 {
  const { width: w, height: h } = recordedJudgeFrameSizeV1(photo.width, photo.height);
  if (w === photo.width && h === photo.height) return photo;
  const out = new Uint8Array(w * h * 4);
  const sum = new Float64Array(4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * photo.height) / h), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * photo.height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * photo.width) / w), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * photo.width) / w));
      sum.fill(0);
      for (let yy = y0; yy < y1; yy++) {
        for (let xx = x0; xx < x1; xx++) {
          const i = (yy * photo.width + xx) * 4;
          for (let c = 0; c < 4; c++) sum[c]! += photo.data[i + c]!;
        }
      }
      const n = (x1 - x0) * (y1 - y0);
      for (let c = 0; c < 4; c++) out[(y * w + x) * 4 + c] = Math.round(sum[c]! / n);
    }
  }
  return { width: w, height: h, data: out };
}

/**
 * Products on a photo's judge frame, counted as Try on and the per-photo runner count them (`countSubjectProducts` on
 * this file's product mask of `recordedJudgeFrameV1(photo)`). The role method reads it for recorded automations with
 * "Only photos with one product", so all three count on one frame. The product is found as Try on finds it (a light
 * backdrop, else a plain one); no backdrop: no product, count 0.
 */
export async function recordedJudgedProductsV1(photo: RecordedRoleSampleV1): Promise<SubjectProductsV1> {
  const frame = recordedJudgeFrameV1(photo);
  const notBackdrop = await judgedNotBackdropMask(frame);
  return notBackdrop ? countSubjectProducts(recordedDominantSubjectV1(notBackdrop, frame.width, frame.height), frame.width, frame.height)
    : { count: 0, ambiguous: false };
}

/**
 * The role method's subject admission on one photo (read-only from `buildCataloguePartAtlas`, strict as a project
 * run): the Tier-0 product must be reliable and our product mask must overlap it by the supplied-matte floor. Asked
 * only when the photo's atlas has a product. Every product mask is judged, one product or several, as the role
 * method judges every photo. The product mask is the one Try on found (a light backdrop, else a plain grey or beige
 * one). False when the judged frame shows neither (the run on that frame would find no product) and when the test
 * cannot run (fail closed: the photo holds, never guesses). `sample` is the frame the judgement is made on (Try on's
 * working-size copy, the runner's photo).
 */
export async function recordedAdmitSubjectV1(sample: RecordedRoleSampleV1, sourceSha256: string): Promise<boolean> {
  const notBackdrop = await judgedNotBackdropMask(sample);
  if (!notBackdrop) return false;
  const subject = recordedDominantSubjectV1(notBackdrop, sample.width, sample.height);
  try {
    // Loaded on use: Try on's chunk does not carry the catalogue runner until a photo is tried.
    const [{ buildCataloguePartAtlas }, { GENERAL_IMAGE_LIMITS }] = await Promise.all([
      import('@/lib/automation/generalImage/catalogueLayerRunner'), import('@/lib/automation/generalImage/types')]);
    const raster = { width: sample.width, height: sample.height, data: recordedBytesOfV1(sample.data) };
    // The catalogue's own working edge (`catalogueWorkingEdge`): photos over the pixel limit are analysed at 1024.
    const atlas = buildCataloguePartAtlas(raster, sourceSha256, { subjectMask: subject, strictSubject: true,
      ...(sample.width * sample.height > GENERAL_IMAGE_LIMITS.maxPixels ? { workingEdge: 1024 } : {}) });
    return atlas.isReliable({ part: 'subject' });
  } catch {
    return false;
  }
}

/**
 * The atlas a replay binds to after the admission test: a turned-down product is unreliable and not there, so a step
 * on "the product" holds as the role method holds a photo whose product outline it cannot trust. The backdrop and
 * the whole frame stay, as on the role method. An admitted product: the atlas itself.
 */
export function recordedAdmittedAtlasV1(atlas: PartAtlas, admitted: boolean): PartAtlas {
  if (admitted || !atlas.listParts().includes('subject')) return atlas;
  const isSubject = (ref: PartRef) => 'part' in ref && ref.part === 'subject';
  return Object.freeze({
    ...atlas,
    getMask: (ref: PartRef, grid: Parameters<PartAtlas['getMask']>[1], roi?: PixelRect) => (isSubject(ref) ? null : atlas.getMask(ref, grid, roi)),
    isReliable: (ref: PartRef) => !isSubject(ref) && atlas.isReliable(ref),
    listParts: () => atlas.listParts().filter((id) => id !== 'subject'),
  });
}
