import type { Compositor } from '@/engine/Compositor';
import type { Document } from '@/model/Document';
import type { AutomationJobItem } from './types';

/** When layers drawn smaller than their pixels were first averaged (docs/adr/0012-layer-quad-transform.md). */
export const SMALL_LAYERS_AVERAGED_AT = Date.UTC(2026, 11, 16, 23, 28, 11);

/**
 * The photo as it was drawn before small layers were averaged, to compare with its saved picture once the other
 * comparisons said no; null for a result made since, which must match without it. The run's own date does not count,
 * because a run can be resumed after the change.
 */
export async function readDrawingBeforeAveraging(
  renderer: Pick<Compositor, 'readEarlierCompositePixelsSrgb'>, document: Document,
  readResult: () => Promise<{ readonly item: Pick<AutomationJobItem, 'endedAt'> | null }>,
): Promise<Uint8Array | null> {
  const madeAt = await readResult().then(({ item }) => item?.endedAt ?? null, () => null);
  return madeAt !== null && madeAt < SMALL_LAYERS_AVERAGED_AT
    ? renderer.readEarlierCompositePixelsSrgb(document, true).data : null;
}
