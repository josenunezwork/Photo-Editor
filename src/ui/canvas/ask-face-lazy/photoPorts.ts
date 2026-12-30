/** What the photo tools behind the bar may call in the Mac app: Claude and the image model through the engine, and the cut-out model of the shell. */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { coverAside } from '@/lib/automation/askSet/coverAside';
import { cutOutAside } from '@/lib/automation/cutTool/cutOutAside';
import { samCutFinder } from '@/lib/automation/cutTool/samCutFinder';
import { chainCan, engineAsk, enginePaint, type ChainCan } from '@/lib/automation/generalImage/chainClient';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { Lacks } from '@/lib/shell/askLacks';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { nativeSegment } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';
import { pageObjectSegmentation } from '@/ui/canvas/segmentation-lazy/objectSegmentationClient';

import { isDeclined, isEngineOff, lacksModel } from './cutterHere';

export interface PhotoToolsCan extends ChainCan { /** The engine is off: the first question to it offers to turn it on. */ readonly isEngineOff: boolean }

/** What the engine will draw with once it is on, by the person's saved choice. The engine itself decides again before each picture. */
async function drawsOnceOn(): Promise<Pick<ChainCan, 'by' | 'paint'>> {
  const setup = await getPlatformHost().engine?.setup({}).catch(() => null), chosen = setup?.ok ? setup.value.pictures?.chosen : null;
  return chosen === 'agy' ? { paint: true, by: 'agy' } : { paint: chosen === 'gemini' };
}

/** What is missing here and can be had is offered once a wish needs it (photoRoad.ts). After Not Now a wish goes the plain way. */
export async function photoToolsCan(hasClaude: boolean, signal: AbortSignal): Promise<PhotoToolsCan> {
  const [can, isOff, model] = await Promise.all([chainCan(signal), isEngineOff(), lacksModel()]), canStart = !can.ask && isOff && hasClaude, lacks: Lacks = { ...model, engine: canStart };
  return { ...can, ...(canStart ? await drawsOnceOn() : {}), ask: (can.ask || canStart) && !isDeclined(lacks), isEngineOff: canStart };
}

/** By the stronger cut-out model, where it is here. Null: the one of before is asked. */
async function strongFound(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal: AbortSignal): Promise<SalientObjectProbability | null> {
  try {
    const { isStrongHere, strongSegment } = await import('@/ui/canvas/segmentation-lazy/strongCutterClient');
    return await isStrongHere() ? await strongSegment(source, signal) : null;
  } catch { signal.throwIfAborted(); return null; }
}

export const photoPorts = async (canPaint: boolean, by?: PhotoToolsCan['by']): Promise<ToolPorts> => ({
  ask: engineAsk, sam: await samCutFinder(), cut: cutOutAside(),
  ...(canPaint ? by ? { by, paint: (one, signal) => enginePaint({ ...one, by }, signal) } : { paint: enginePaint } : {}),
  async cutout({ data, height, width }, signal) {
    const found = await strongFound({ width, height, rgba: new Uint8Array(data) }, signal) ?? await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { signal })
      ?? await pageObjectSegmentation().model(signal).segmentObject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }).catch(() => { signal.throwIfAborted(); return null; });
    if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
    return coverAside(found, { width, height });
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
