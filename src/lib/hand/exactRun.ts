import type { FoundLine } from '@/lib/restoreOldPhoto/findLines';
import type { Patch } from '@/lib/restoreOldPhoto/patches';
import type { SpeckFind } from '@/lib/specks/findSpecks';
import { leastSpeckScore } from '@/lib/specks/speckAmount';
import { planSpeckPatches, type SpeckMask, type SpeckPatchPlan } from '@/lib/specks/speckPatches';
import { EXACT_USES, type ExactUse } from './exactUses';
import { cutOut, type HandPatch } from './patch';
import type { HandAnswer } from './play';
import { cornersOf, type HandRect } from './shape';
import type { HandPhoto } from './snapPath';

/** What an exact stroke asks for: which tool, on which photo, and where a thing must lie to be meant. */
export interface ExactAsk { readonly use: ExactUse; readonly photo: HandPhoto; readonly box: HandRect; /** How readily a mark counts, 0 to 1. */ readonly amount: number }

/** What came of it; `missing` when the tool cannot run here. */
type ExactDone = { readonly found: number; readonly patch: HandPatch | null } | 'missing';

/** Each tool's own finder and repair, wherever they run: in their workers beside the page, or right here without one. Null when stopped. */
export interface ExactTools {
  readonly findSpecks: (photo: HandPhoto, signal: AbortSignal) => Promise<readonly SpeckFind[] | null>;
  /** The new bytes of each plan's `rect`. */
  readonly fillSpecks: (jobs: readonly { readonly plan: SpeckPatchPlan; readonly surround: Uint8Array }[], finds: readonly SpeckMask[], signal: AbortSignal) => Promise<readonly (Uint8Array | null)[] | null>;
  readonly mendFolds: (photo: HandPhoto, within: HandRect, signal: AbortSignal) => Promise<{ readonly lines: readonly FoundLine[]; readonly patches: readonly Patch[] } | null>;
  readonly findSkinSpots: (photo: HandPhoto, signal: AbortSignal) => Promise<readonly SpeckMask[] | 'missing' | null>;
}

interface Piece { readonly rect: HandRect; readonly pixels: ArrayLike<number>; readonly covers: (at: number) => boolean }

/** All pieces as one patch, just large enough for them. */
function joined(pieces: readonly Piece[]): HandPatch | null {
  let left = Infinity, top = Infinity, right = -1, bottom = -1;
  const each = (lay: (pixels: ArrayLike<number>, from: number, x: number, y: number) => void) => {
    for (const { rect, pixels, covers } of pieces) for (let v = 0, at = 0; v < rect.h; v += 1) for (let u = 0; u < rect.w; u += 1, at += 1) if (covers(at)) lay(pixels, at * 4, rect.x + u, rect.y + v);
  };
  each((_, __, x, y) => { left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y); });
  if (right < 0) return null;
  const rect = { x: left, y: top, w: right - left + 1, h: bottom - top + 1 }, data = new Uint8ClampedArray(rect.w * rect.h * 4);
  each((pixels, from, x, y) => {
    const to = ((y - top) * rect.w + x - left) * 4;
    data[to] = pixels[from]!; data[to + 1] = pixels[from + 1]!; data[to + 2] = pixels[from + 2]!; data[to + 3] = 255;
  });
  return { rect, data };
}

/** Finds and mends with one tool. Null when it was stopped. */
async function mendExactly({ use, photo, box, amount }: ExactAsk, tools: ExactTools, signal: AbortSignal): Promise<ExactDone | null> {
  if (use === 'folds') {
    const done = await tools.mendFolds(photo, box, signal);
    return done && { found: done.lines.length, patch: joined(done.patches.map(({ x, y, width, height, data }) => ({ rect: { x, y, w: width, h: height }, pixels: data, covers: (at) => data[at * 4 + 3] === 255 }))) };
  }
  // A thin line that stands alone may be the lit rim of a shoe as well as a hair: a program sees which, and draws along it.
  const all = use === 'specks' ? (await tools.findSpecks(photo, signal))?.filter((one) => one.kind === 'speck' && one.score >= leastSpeckScore(amount * 100)) : await tools.findSkinSpots(photo, signal);
  if (!all || all === 'missing') return all ?? null;
  const finds = all.filter((one) => {
    const x = one.left + one.width / 2, y = one.top + one.height / 2;
    return x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h;
  });
  if (!finds.length) return { found: 0, patch: null };
  const jobs = planSpeckPatches(finds, photo.width, photo.height).map((plan) => ({ plan, surround: new Uint8Array(cutOut(photo, plan.surround).buffer) }));
  const filled = await tools.fillSpecks(jobs, all, signal);
  return filled && {
    found: finds.length,
    patch: joined(jobs.flatMap(({ plan: { rect, mask } }, i) => { const pixels = filled[i]; return pixels ? [{ rect, pixels, covers: (at: number) => mask[at] === 1 && pixels[at * 4 + 3] === 255 }] : []; })),
  };
}

/** One exact stroke, and what is said of it. Where the tool finds nothing, the photo stays as it is. */
export async function runExact(ask: ExactAsk, tools: ExactTools, signal: AbortSignal): Promise<HandAnswer> {
  const { name } = EXACT_USES[ask.use], path = cornersOf(ask.box), done = await mendExactly(ask, tools, signal).catch(() => null);
  if (!done || done === 'missing') return { say: `${name} ${done ? 'cannot run here' : 'did not finish'}. The photo is as it was: do it with strokes.`, patch: null, path };
  const { found, patch } = done;
  if (!patch) return { say: `${name} found nothing there. The photo is as it was: do what you see with strokes.`, patch: null, path, numbers: { found: 0 } };
  return { say: `${name}: found ${found} and mended ${found === 1 ? 'it' : 'them'}. Do what you still see with strokes.`, patch, path: cornersOf(patch.rect), numbers: { found } };
}
