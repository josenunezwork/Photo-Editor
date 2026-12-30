/** What the photo tools behind the bar may call in the Mac app: Claude and the image model through the engine, and the cut-out model of the shell. */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { cutOutAside } from '@/lib/automation/cutTool/cutOutAside';
import { samCutFinder } from '@/lib/automation/cutTool/samCutFinder';
import { chainCan, engineAsk, enginePaint, type ChainCan } from '@/lib/automation/generalImage/chainClient';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { nativeSegment } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';

const NOTHING: ChainCan = { ask: false, paint: false, say: '' };

/** Only where the shell has the cut-out model: in the web app, and before the engine answers, a wish goes the plain way. */
export async function photoToolsCan(signal: AbortSignal): Promise<ChainCan> {
  const status = await getPlatformHost().models?.status({});
  return status?.ok && status.value.available.includes('isnet') ? chainCan(signal) : NOTHING;
}

export const photoPorts = async (canPaint: boolean): Promise<ToolPorts> => ({
  ask: engineAsk, sam: await samCutFinder(), cut: cutOutAside(),
  ...(canPaint ? { paint: enginePaint } : {}),
  async cutout({ data, height, width }, signal) {
    const found = await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { signal });
    if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
    return coverAt(found, { width, height });
  },
});

/** The open photo as it looks now, in full size; null when it is not the one in front any more, changed while it was read, or the canvas cannot say. */
export async function readOpenPhoto(document: Document, signal: AbortSignal): Promise<Pixels | null> {
  flushPendingRasterCommit();
  await awaitPendingFullResolutionUpgrade(document.id);
  const renderer = shopReadyPort()?.renderer() ?? null;
  if (useEditorStore.getState().document !== document || !renderer || renderer.isContextLost()) return null;
  const read = await readPixelOnlyDocumentOutput('flatten', document, (one) => renderer.readCompositePixelsSrgbAsync(one, signal));
  return read && !signal.aborted && useEditorStore.getState().document === document ? { width: read.width, height: read.height, data: new Uint8ClampedArray(read.data) } : null;
}
