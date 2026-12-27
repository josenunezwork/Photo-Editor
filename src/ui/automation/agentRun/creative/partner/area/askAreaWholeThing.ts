import { enlargeMask, ensureFeatheredAreaMask } from '@/lib/selection/areaMaskFeather';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { askObjectSelectorWorkSize } from '@/ui/canvas/segmentation-lazy/askObjectSelector';
import type { PromptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import { readMask, wholeThingAsked, wholeThingGrid } from '@/ui/canvas/segmentation-lazy/wholeThingAsked';
import { defaultFeatherRadius } from './askAreaBrushRaster';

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

function sameThing(a: Uint8Array, b: Uint8Array): boolean {
  let both = 0, either = 0;
  for (let i = 0; i < a.length; i += 1) { if (a[i] && b[i]) both += 1; if (a[i] || b[i]) either += 1; }
  return either > 0 && both >= SAME_THING * either;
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
  const work = askObjectSelectorWorkSize(docWidth, docHeight), grid = wholeThingGrid(work);
  if (!sameThing(readMask(mark, docWidth, docHeight, grid), readMask(found, docWidth, docHeight, grid))) return null;
  const whole = await wholeThingAsked({ mark: readMask(mark, docWidth, docHeight, work), ...work, pixels, sampleKey, signal, ...(options.client ? { client: options.client } : {}) });
  if (!whole) return null;
  const featherRadiusPx = Math.max(2, Math.round((defaultFeatherRadius(docWidth, docHeight) * work.width) / docWidth));
  const soft = ensureFeatheredAreaMask(Float32Array.from(whole, (v) => (v ? 1 : 0)), work.width, work.height, { featherRadiusPx });
  const out = enlargeMask(soft, work.width, work.height, docWidth, docHeight);
  // What was marked stays as it is: its outline has been read up close already.
  for (let i = 0; i < out.length; i += 1) if (mark[i]! > out[i]!) out[i] = mark[i]!;
  return out;
}
