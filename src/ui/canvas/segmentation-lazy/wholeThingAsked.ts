/** All of a thing the finder has shown a part of: the whole sofa for one half. For Ask's second click and for Quick Selection's. */
import { dilate, erode } from '@/lib/marketplace/morphology';
import { fillSmallHoles, removeSmallIslands } from '@/lib/segmentation/sam2MaskSelection';
import { WHOLE_THING_GAP, pieceRound, wholeThing } from '@/lib/segmentation/wholeThing';
import type { PixelBuffer } from '@/tools/select/fuzzy';

import { promptSegmentationClient, type PromptSegmentationClient } from './promptSegmentationClient';

/** The grid the whole thing is looked for on: as fine as the finder's own answers. */
const GRID_EDGE = 256;
interface Size { readonly width: number; readonly height: number }

const cellOf = ({ width, height }: Size): number => Math.max(1, Math.max(width, height) / GRID_EDGE);
export function wholeThingGrid(work: Size): Size {
  const cell = cellOf(work);
  return { width: Math.max(1, Math.round(work.width / cell)), height: Math.max(1, Math.round(work.height / cell)) };
}

/** Where a mask is at least half on, 0 or 1, at another size. */
export function readMask(mask: Float32Array | Uint8Array, docWidth: number, docHeight: number, { width, height }: Size): Uint8Array {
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

/** Adds `piece` to `whole`, and the seam between the two: what a closing fills within reach of both. */
function join(whole: Uint8Array, piece: Uint8Array, { width, height }: Size, seam: number): void {
  const both = whole.map((v, i) => (v || piece[i] ? 1 : 0)), nearWhole = dilate(whole, width, height, seam);
  const closed = erode(dilate(both, width, height, seam), width, height, seam);
  const nearPiece = dilate(piece.map((v, i) => (v && !whole[i] ? 1 : 0)), width, height, seam);
  for (let i = 0; i < whole.length; i += 1) if (both[i] || (closed[i] && nearWhole[i] && nearPiece[i])) whole[i] = 1;
}

/** `mark` with everything that belongs to it, 0 or 1 at `width` by `height`, the finder's own size; null where the finder sees nothing larger. The finder must hold the photo already, so nothing is encoded or downloaded here. */
export async function wholeThingAsked({ mark, width, height, pixels, within, sampleKey, signal, client = promptSegmentationClient() }: Size & {
  readonly mark: Uint8Array;
  /** Where the whole thing is known to lie, on a grid of its own over the photo. */
  readonly within?: Size & { readonly mask: Uint8Array };
  /** The photo as the finder holds it, under `sampleKey`. */
  readonly pixels: PixelBuffer;
  readonly sampleKey: string;
  readonly signal: AbortSignal;
  readonly client?: Pick<PromptSegmentationClient, 'decode'>;
}): Promise<Uint8Array | null> {
  const work = { width, height }, cell = cellOf(work), grid = wholeThingGrid(work), marked = readMask(mark, width, height, grid);
  // One point as a one-point stroke: a single answer, without the extra looks a click takes at its surroundings.
  const pieceAt = async (x: number, y: number, output: Size): Promise<Uint8Array | null> => {
    const answer = await client.decode({ sampleKey, mode: 'stroke', points: [{ x: ((x + 0.5) * output.width) / grid.width, y: ((y + 0.5) * output.height) / grid.height }], output, signal });
    return answer.ok ? answer.value.alpha : null;
  };
  const thing = await wholeThing({ ...grid, rgba: readColors(pixels, grid), mark: marked, ...(within ? { within: readMask(within.mask, within.width, within.height, grid) } : {}), ask: (x, y) => (signal.aborted ? Promise.resolve(null) : pieceAt(x, y, grid)) });
  if (!thing || signal.aborted) return null;
  // The answer again at the finder's own size, joined to the outline that is on the photo now.
  const whole = mark.slice();
  for (const { x, y } of thing.places) {
    const piece = await pieceAt(x, y, work);
    if (signal.aborted) return null;
    const round = piece && thing.round ? pieceRound(whole, piece, work.width) : null;
    if (piece) join(whole, round ?? piece, work, Math.ceil((WHOLE_THING_GAP * cell) / 2));
  }
  fillSmallHoles(whole, work.width, work.height);
  removeSmallIslands(whole, work.width, work.height);
  return whole;
}
