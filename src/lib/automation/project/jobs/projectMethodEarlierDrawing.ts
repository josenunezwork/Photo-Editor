import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { AutomationJobItem } from './types';
import { sameVisibleProjectMethodPixels } from './projectMethodResultResources';

/** When layers drawn smaller than their pixels were first averaged (docs/adr/0012-layer-quad-transform.md). */
export const SMALL_LAYERS_AVERAGED_AT = Date.UTC(2026, 11, 16, 23, 28, 11);

/**
 * Whether a photo that no longer draws as its saved picture did so before small layers were averaged. Asked only after
 * the other comparisons said no, and only a result made before that change may pass: the saved picture of a later one
 * cannot have been drawn that way. The run's own date does not count, because a run can be resumed after the change.
 */
export async function matchesDrawingBeforeAveraging(
  renderer: Pick<Compositor, 'readEarlierCompositePixelsSrgb'>, document: Document, stored: Uint8Array,
  readResult: () => Promise<{ readonly item: Pick<AutomationJobItem, 'endedAt'> | null }>,
): Promise<boolean> {
  const madeAt = await readResult().then(({ item }) => item?.endedAt ?? null, () => null);
  return madeAt !== null && madeAt < SMALL_LAYERS_AVERAGED_AT
    && sameVisibleProjectMethodPixels(renderer.readEarlierCompositePixelsSrgb(document, true).data, stored);
}
