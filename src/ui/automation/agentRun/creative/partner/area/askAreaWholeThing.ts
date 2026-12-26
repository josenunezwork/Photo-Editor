import { dilate, erode } from '@/lib/marketplace/morphology';
import { fillSmallHoles, removeSmallIslands } from '@/lib/segmentation/sam2MaskSelection';
import { WHOLE_THING_GAP, pieceRound, wholeThing } from '@/lib/segmentation/wholeThing';
import { enlargeMask, ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { askObjectSelectorWorkSize } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import { promptSegmentationClient, type PromptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import { defaultFeatherRadius } from './askAreaBrushRaster';

/** The grid the whole thing is looked for on: as fine as the finder's own answers. */
const GRID_EDGE = 256;
/** A click whose answer is the mark on the photo to this degree (shared over joined) is a click on the same thing. */
const SAME_THING = 0.5;

export interface AskAreaWholeThingOptions {
  /** What the finder answered to this click, and the mark on the photo: document-sized, 0..1. */
  readonly found: Float32Array;
  readonly mark: Float32Array;
  readonly docWidth: number;
  readonly docHeight: number;
  /** The photo as the finder holds it, under `sampleKey`. */
  readonly pixels: PixelBuffer;
  readonly sampleKey: string;
  readonly signal: AbortSignal;
  /** For tests. */
  readonly client?: Pick<PromptSegmentationClient, 'decode'>;
}

interface Size { readonly width: number; readonly height: number }

function readMask(mask: Float32Array, docWidth: number, docHeight: number, { width, height }: Size): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(docHeight - 1, Math.floor(((y + 0.5) * docHeight) / height)) * docWidth;
    for (let x = 0; x < width; x += 1) if (mask[row + Math.min(docWidth - 1, Math.floor(((x + 0.5) * docWidth) / width))]! >= 0.5) out[y * width + x] = 1;
  }
  return out;
}

/** The photo with each cell the mean of its pixels. */
function readColors({ data, width: w, height: h }: PixelBuffer, { width, height }: Size): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const x0 = Math.floor((x * w) / width), x1 = Math.max(x0 + 1, Math.floor(((x + 1) * w) / width));
    const y0 = Math.floor((y * h) / height), y1 = Math.max(y0 + 1, Math.floor(((y + 1) * h) / height));
    const count = (x1 - x0) * (y1 - y0), at = (y * width + x) * 4;
    for (let c = 0; c < 4; c += 1) {
      let sum = 0;
      for (let py = y0; py < y1; py += 1) for (let px = x0; px < x1; px += 1) sum += data[(py * w + px) * 4 + c]!;
      out[at + c] = Math.round(sum / count);
    }
  }
  return out;
}

function sameThing(a: Uint8Array, b: Uint8Array): boolean {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i += 1) { if (a[i] && b[i]) both += 1; if (a[i] || b[i]) either += 1; }
  return either > 0 && both >= SAME_THING * either;
}

/** Adds `piece` to `whole`, and the seam between the two: what a closing fills within reach of both. */
function join(whole: Uint8Array, piece: Uint8Array, { width, height }: Size, seam: number): void {
  const both = whole.map((v, i) => (v || piece[i] ? 1 : 0)), nearWhole = dilate(whole, width, height, seam);
  const closed = erode(dilate(both, width, height, seam), width, height, seam);
  const nearPiece = dilate(piece.map((v, i) => (v && !whole[i] ? 1 : 0)), width, height, seam);
  for (let i = 0; i < whole.length; i += 1) if (both[i] || (closed[i] && nearWhole[i] && nearPiece[i])) whole[i] = 1;
}

/**
 * A second click on a marked thing asks for all of it: the whole sofa when the mark is one half. Null when the click
 * found another thing than the mark, or when the finder sees nothing larger; then the click's own answer stands. The
 * finder must hold the photo already, so nothing is encoded or downloaded here. The outline is the finder's own, soft:
 * the caller reads it again up close, as it does for every click.
 */
export async function askAreaWholeThing(options: AskAreaWholeThingOptions): Promise<Float32Array | null> {
  const { found, mark, docWidth, docHeight, pixels, sampleKey, signal } = options;
  if (mark.length !== docWidth * docHeight || found.length !== mark.length || !(pixels.width > 0 && pixels.height > 0)) return null;
  const work = askObjectSelectorWorkSize(docWidth, docHeight), cell = Math.max(1, Math.max(work.width, work.height) / GRID_EDGE);
  const grid = { width: Math.max(1, Math.round(work.width / cell)), height: Math.max(1, Math.round(work.height / cell)) };
  const marked = readMask(mark, docWidth, docHeight, grid);
  if (!sameThing(marked, readMask(found, docWidth, docHeight, grid))) return null;
  const client = options.client ?? promptSegmentationClient();
  // One point as a one-point stroke: a single answer, without the extra looks a click takes at its surroundings.
  const pieceAt = async (x: number, y: number, output: Size): Promise<Uint8Array | null> => {
    const answer = await client.decode({ sampleKey, mode: 'stroke', points: [{ x: ((x + 0.5) * output.width) / grid.width, y: ((y + 0.5) * output.height) / grid.height }], output, signal });
    return answer.ok ? answer.value.alpha : null;
  };
  const thing = await wholeThing({ ...grid, rgba: readColors(pixels, grid), mark: marked, ask: (x, y) => (signal.aborted ? Promise.resolve(null) : pieceAt(x, y, grid)) });
  if (!thing || signal.aborted) return null;
  // The answer again at the finder's own size, joined to the outline that is on the photo now.
  const whole = readMask(mark, docWidth, docHeight, work);
  for (const { x, y } of thing.places) {
    const piece = await pieceAt(x, y, work);
    if (signal.aborted) return null;
    const round = piece && thing.round ? pieceRound(whole, piece, work.width) : null;
    if (piece) join(whole, round ?? piece, work, Math.ceil((WHOLE_THING_GAP * cell) / 2));
  }
  fillSmallHoles(whole, work.width, work.height);
  removeSmallIslands(whole, work.width, work.height);
  const featherRadiusPx = Math.max(2, Math.round((defaultFeatherRadius(docWidth, docHeight) * work.width) / docWidth));
  const soft = ensureFeatheredAreaMask(Float32Array.from(whole, (v) => (v ? 1 : 0)), work.width, work.height, { featherRadiusPx });
  const out = enlargeMask(soft, work.width, work.height, docWidth, docHeight);
  // What was marked stays as it is: its outline has been read up close already.
  for (let i = 0; i < out.length; i += 1) if (mark[i]! > out[i]!) out[i] = mark[i]!;
  return out;
}
