/** What the photo tools behind the bar may call in the Mac app: Claude and the image model through the engine, and the cut-out model of the shell. */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { coverAside } from '@/lib/automation/askSet/coverAside';
import { cutOutAside } from '@/lib/automation/cutTool/cutOutAside';
import { samCutFinder } from '@/lib/automation/cutTool/samCutFinder';
import { asFinder } from '@/lib/automation/cutTool/smallFind';
import { chainCan, engineAsk, enginePaint, type ChainCan } from '@/lib/automation/generalImage/chainClient';
import { KEY_ASKS } from '@/lib/automation/askWay/askByKey';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import type { SalientObjectProbability } from '@/lib/segmentation/salientObjectModel';
import type { Lacks } from '@/lib/shell/askLacks';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { createSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerHost';
import { nativeSegment } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';
import { pageObjectSegmentation } from '@/ui/canvas/segmentation-lazy/objectSegmentationClient';

import { isDeclined, isEngineOff, isSpareHere, lacksModel } from './cutterHere';
import { groundStepsAside } from './groundStepsAside';

export interface PhotoToolsCan extends ChainCan { /** The engine is off: the first question to it offers to turn it on. */ readonly isEngineOff: boolean; /** Only the Not Now to the cut-out model keeps the photo tools away. */ readonly isCutDeclined: boolean }

/** What the engine will draw with once it is on, by the person's saved choice. The engine itself decides again before each picture. */
async function drawsOnceOn(): Promise<Pick<ChainCan, 'by' | 'paint'>> {
  const setup = await getPlatformHost().engine?.setup({}).catch(() => null), chosen = setup?.ok ? setup.value.pictures?.chosen : null;
  return chosen === 'agy' ? { paint: true, by: 'agy' } : { paint: chosen === 'gemini' };
}

/** What is missing here and can be had is offered once a wish needs it (photoRoad.ts). After Not Now a wish goes the plain way. */
export async function photoToolsCan(hasClaude: boolean, signal: AbortSignal, byKey = false): Promise<PhotoToolsCan> {
  if (byKey) {
    // Looks go from the shell; only a picture by the image model still needs the engine.
    const [can, isOff, model] = await Promise.all([chainCan(signal), isEngineOff(), lacksModel()]), isCutDeclined = isDeclined({ ...model, engine: false });
    return { ...can, ...(isOff ? await drawsOnceOn() : {}), asks: KEY_ASKS, ask: !isCutDeclined, isEngineOff: isOff, isCutDeclined };
  }
  const [can, isOff, model] = await Promise.all([chainCan(signal), isEngineOff(), lacksModel()]), canStart = !can.ask && isOff && hasClaude, lacks: Lacks = { ...model, engine: canStart };
  return { ...can, ...(canStart ? await drawsOnceOn() : {}), ask: (can.ask || canStart) && !isDeclined(lacks), isEngineOff: canStart, isCutDeclined: (can.ask || canStart) && isDeclined({ ...lacks, engine: false }) };
}

/** A wish over photos was sent: the cut-out model starts while the first answer is written. When Ask is closed its memory goes back. */
export const warmCutter = (signal: AbortSignal): void => { void import('@/ui/canvas/segmentation-lazy/strongCutterClient').then((one) => one.warmStrong(signal)).catch(() => undefined); };
export const restCutter = (): void => { void import('@/ui/canvas/segmentation-lazy/strongCutterClient').then((one) => { one.restStrong(); }).catch(() => undefined); };
/** The same for a photo already made small by whoever holds it. */
async function strongFoundSmall(input: Float32Array, signal: AbortSignal): Promise<SalientObjectProbability | null> {
  try {
    const { isStrongHere, strongPrepared } = await import('@/ui/canvas/segmentation-lazy/strongCutterClient');
    return await isStrongHere() ? await strongPrepared(input, signal) : null;
  } catch { signal.throwIfAborted(); return null; }
}
/** By the stronger cut-out model, where it is here. Null: the one of before is asked. */
async function strongFound(source: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }, signal: AbortSignal): Promise<SalientObjectProbability | null> {
  try {
    const { isStrongHere, strongSegment } = await import('@/ui/canvas/segmentation-lazy/strongCutterClient');
    return await isStrongHere() ? await strongSegment(source, signal) : null;
  } catch { signal.throwIfAborted(); return null; }
}
const isStrongHere = (): Promise<boolean> => import('@/ui/canvas/segmentation-lazy/strongCutterClient').then((one) => one.isStrongHere()).catch(() => false);
/** By the one of before. */
async function spareFound({ data, height, width }: Pixels, signal: AbortSignal): Promise<SalientObjectProbability | null> {
  return await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { signal })
    ?? await pageObjectSegmentation().model(signal).segmentObject({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }).catch(() => { signal.throwIfAborted(); return null; });
}
const coverOr = (found: SalientObjectProbability | null, size: Pick<Pixels, 'height' | 'width'>): ReturnType<typeof coverAside> => {
  if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
  return coverAside(found, size);
};

export const photoPorts = async (canPaint: boolean, by?: PhotoToolsCan['by'], asks?: number, looks: ToolPorts['ask'] = engineAsk): Promise<ToolPorts> => ({
  ask: looks, ...(asks === undefined ? {} : { asks }), sam: await samCutFinder(), cut: cutOutAside(),
  ...(canPaint ? by ? { by, paint: (one, signal) => enginePaint({ ...one, by }, signal) } : { paint: enginePaint } : {}),
  fill: Object.assign(async ({ data, height: h, width: w }: Pixels, state: Uint8Array<ArrayBuffer>, signal: AbortSignal) => {
    const made = await runSelectionFillWorker(createSelectionFillWorker, { kind: 'texture', region: { x: 0, y: 0, w, h }, pixels: data.slice(), state }, { signal, idea: 'if-here' });
    signal.throwIfAborted();
    return made.kind === 'ok' ? made.pixels : null;
  }, { steps: groundStepsAside(createSelectionFillWorker) }),
  cutout: asFinder(async (photo: Pixels, signal: AbortSignal) => {
    const { data, height, width } = photo;
    return coverOr(await strongFound({ width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, signal) ?? await spareFound(photo, signal), { width, height });
  }, await isStrongHere() ? { small: strongFoundSmall } : {}),
  // The two do not fail at the same things: where the stronger one is refused, the one of before often has it whole.
  isSharp: isStrongHere,
  ...(await isStrongHere() && await isSpareHere() ? { cutoutElse: async ({ data, height, width }, signal) => coverOr(await spareFound({ data, height, width }, signal), { width, height }) } satisfies Pick<ToolPorts, 'cutoutElse'> : {}),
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
