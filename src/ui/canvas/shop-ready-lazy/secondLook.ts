import type { Compositor } from '@/engine/Compositor';
import { findSubjectAcrossSurfaces } from '@/lib/selection/subjectAcrossSurfaces';
import { fitSubjectOutline } from '@/lib/selection/subjectOutline';
import type { Document } from '@/model/Document';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { cutoutDoubt, type CutoutDoubt } from '@/tools/paint/cutoutMend';

import { cutoutOnGroundAsync, GROUND_GRID } from './cutoutOnGround';

/** What is not sure about a cut-out that was found without a doubt: a busy ground, a kept shadow, or a product too like its ground. */
export type CutoutConcern = 'blend' | 'ground' | 'shade';
export interface FoundCutout {
  readonly selection: Selection | null;
  readonly doubt: CutoutDoubt | null;
  /** From a second look; absent when there was none. */
  readonly concern?: CutoutConcern | null;
}

const PHOTO_EDGE = 1500;
/** On a ground this white the finder is right as it is. */
const WHITE = 248;
/** More that looks like shaded ground, less of the outline on an edge like the rest of it, or a longer stretch on none: a person looks first. */
const LEAST_ON_EDGE = 0.9, LONGEST_LOOSE = 0.01, MOST_SHADE = 0.3;

/** `mask` on a grid of `w` by `h`, one value a cell. */
function small(read: (at: number) => number, width: number, height: number, w: number, h: number): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) out[y * w + x] = read(Math.floor((y + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w));
  return out;
}

/**
 * Looks again at what the finder found on a ground that is not white, before it goes on white by itself. The photo is
 * only read. What it cannot tell stays as the finder left it.
 */
export async function lookAgain(document: Document, found: FoundCutout, renderer: Pick<Compositor, 'captureCompositeSampleAsync' | 'refineSubjectCutoutGpu'>,
  signal: AbortSignal): Promise<FoundCutout> {
  const { doubt, selection } = found;
  if (!selection?.bounds || (doubt && doubt.kind !== 'edge' && doubt.kind !== 'unsure')) return found;
  const bare = { ...document, selection: null }, { height, width } = document;
  const photo = await renderer.captureCompositeSampleAsync(bare, PHOTO_EDGE, signal);
  if (!photo || signal.aborted) return found;
  const whites = [0, photo.width - 1, (photo.height - 1) * photo.width, photo.height * photo.width - 1];
  if (whites.every((at) => Math.min(photo.data[at * 4]!, photo.data[at * 4 + 1]!, photo.data[at * 4 + 2]!) >= WHITE)) return found;
  const scale = Math.min(1, GROUND_GRID / Math.max(photo.width, photo.height)), w = Math.round(photo.width * scale), h = Math.round(photo.height * scale);
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  if (signal.aborted) return found;
  const across = findSubjectAcrossSurfaces(photo);
  const looks = [
    // What touches the photo's side holds ground, or is cut off by it: it says nothing about where the product ends.
    ...(doubt?.kind === 'edge' ? [] : [small((at) => Math.round(255 * selection.data[at]!), width, height, w, h)]),
    ...(across ? [small((at) => across.seed[at]!, across.width, across.height, w, h)] : []),
  ];
  const told = await cutoutOnGroundAsync(photo, looks, signal);
  if (!told || signal.aborted) return found;
  await new Promise<void>((resolve) => { setTimeout(resolve, 0); });
  if (signal.aborted) return found;
  const outline = fitSubjectOutline(told.seed, told.width, told.height, photo);
  const alpha = await renderer.refineSubjectCutoutGpu(bare, outline, photo, signal);
  if (alpha?.length !== width * height || signal.aborted) return found;
  const again = createSelectionFromNormalizedMask(width, height, Float32Array.from(alpha, (value) => value / 255));
  return {
    selection: again,
    doubt: cutoutDoubt(again, false),
    concern: told.shade > MOST_SHADE || told.onEdge < LEAST_ON_EDGE ? 'shade' : told.longest > LONGEST_LOOSE ? 'blend' : null,
  };
}
