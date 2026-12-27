import type { Compositor } from '@/engine/Compositor';
import { documentToSourcePoint, prepareSourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { cut, healAlong } from '@/tools/paint/healAlong';
import type { HealSession } from '@/ui/canvas/hooks/interactionTypes';
import { selectionValue } from './coverage';
import { uploadHealedRect, type HealScratchStroke } from './healScratchStroke';
import type { HealPoint } from './healStroke';
import type { PixelRegionRect } from './regionTileHistory';

/** Edge of one checked upload, a multiple of the stroke's history tiles. */
const BLOCK = 256;

/**
 * Heals the stroke of `session` again and shows it. See `healScratchAgain`, which calls it.
 *
 * No install carries this file: `healScratchStroke.ts` records the stroke and asks for it.
 */
export function repairStroke(
  session: HealSession, stroke: HealScratchStroke, compositor: Compositor, signal: AbortSignal, waiting: readonly HealPoint[], shown: () => void,
): Promise<void> | null {
  const { document, options, target } = session;
  const toDocument = prepareSourceToDocumentPoint(target.layer);
  const at = { x: 0, y: 0 };
  const show = (rect: PixelRegionRect, now: Uint8Array, healed: Uint8Array): void => {
    for (let y = Math.floor(rect.y / BLOCK) * BLOCK; y < rect.y + rect.h; y += BLOCK) for (let x = Math.floor(rect.x / BLOCK) * BLOCK; x < rect.x + rect.w; x += BLOCK) {
      const x0 = Math.max(x, rect.x);
      const y0 = Math.max(y, rect.y);
      const block = { x: x0, y: y0, w: Math.min(x + BLOCK, rect.x + rect.w) - x0, h: Math.min(y + BLOCK, rect.y + rect.h) - y0 };
      const before = cut(now, rect, block);
      const after = cut(healed, rect, block);
      if (!after.some((value, index) => value !== before[index])) continue;
      uploadHealedRect(session, compositor, block, before, after);
      // What a dab could not heal is healed now. On an empty layer nothing is, and its message stays.
      session.refusal = undefined;
    }
    shown();
  };
  try {
    return healAlong(stroke, {
      draft: show,
      rest: [...waiting, session.endpoint].map((point) => documentToSourcePoint(target.layer, point)),
      size: target,
      read: (rect) => session.pixels.read(rect),
      strengthAt: (x, y) => (toDocument(x + 0.5, y + 0.5, at) ? options.brushOpacity / 100 * selectionValue(document.selection, at.x, at.y) : 0),
      signal,
      fill: async (region, pixels, state, kind) => {
        const engine = await import('./selectionFillWorkerFactory').catch(() => null);
        // The worker takes over what it is given, and `healAlong` still reads the hole when the answer comes.
        const result = engine && !signal.aborted ? await engine.runSelectionFillWorker(engine.createSelectionFillWorker, { kind, region, pixels, state: state.slice() }, { signal, idea: 'if-here' }) : null;
        return result?.kind === 'ok' ? result.pixels : null;
      },
    })?.then((result) => {
      if (result && !signal.aborted) show(result.rect, result.now, result.healed);
    }) ?? null;
  } catch (error) {
    return Promise.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
