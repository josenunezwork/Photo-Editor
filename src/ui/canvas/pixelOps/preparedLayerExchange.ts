import type { Compositor } from '@/engine/Compositor';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { opaquePixelBounds } from '@/ui/canvas/snapshot/exportRegions';

/**
 * A whole-layer result made ready and checked bit for bit beside the photo while the window goes on. The transaction then
 * takes it in by an exchange, with nothing left to wait for. Null when that cannot be done, as on a full graphics card:
 * the transaction then writes and checks the pixels itself, as it always did.
 */
export async function prepareLayerExchange(
  compositor: Compositor, layerId: string, backupId: string, finalId: string, pixels: PixelBuffer, signal?: AbortSignal,
) {
  const unchanged = await compositor.prepareLayerExchangeAsync?.(
    layerId, backupId, finalId, pixels.width, pixels.height, pixels.data, opaquePixelBounds(pixels), signal,
  );
  if (!unchanged) return null;
  return {
    /** Both copies exist already: Undo's holds the photo once the exchange is made, and Redo's was checked against the result. */
    copyLayer: (_sourceId: string, targetId: string): boolean => targetId === finalId || unchanged(),
    uploadAndVerify: (): boolean => compositor.exchangeLayerPixels(layerId, backupId),
    discard: (): void => { for (const id of [backupId, finalId]) compositor.disposeBackupResource(id); },
  };
}
