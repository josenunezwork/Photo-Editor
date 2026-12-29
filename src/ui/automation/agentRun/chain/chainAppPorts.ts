/** What a job in steps may call in the Mac app: Claude and the image model through the engine, the cut-out model of the shell, and the fill of Content-Aware Fill. */
import { programPort } from '@/lib/automation/askChain/programPort';
import { NoAnswer, type ChainPorts, type Pixels } from '@/lib/automation/askChain/types';
import { programBoxPort } from '@/lib/automation/generalImage/capability/programBoxRun';
import { chainCan, chainEngineAt, engineAsk, enginePaint, type ChainCan } from '@/lib/automation/generalImage/chainClient';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { generalImageSessionAddress } from '@/ui/automation/agentRun/generalImage/generalImageConnection';
import { createSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';
import { runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerHost';
import { nativeSegment, type NativeMask } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';

import type { OpenPhoto } from './chainJob';

const NOTHING: ChainCan = { ask: false, paint: false, say: '' };

/** Before every question: the engine may have been started anew since, with another link. */
const atEngine = <T>(call: () => Promise<T>): Promise<T> => { chainEngineAt(generalImageSessionAddress()); return call(); };

/** Only where the shell has the cut-out model: in the web app, and before the engine answers, nothing is offered. */
export async function chainAble(signal?: AbortSignal): Promise<ChainCan> {
  const status = await getPlatformHost().models?.status({});
  return status?.ok && status.value.available.includes('isnet') ? atEngine(() => chainCan(signal)) : NOTHING;
}

/** The model's soft mask at the size of the photo, brought there as the harness does it (`localTools` in desktop/scripts/askHarness/chainPorts.ts). */
function coverAt({ alpha, height: high, width: wide }: NativeMask, width: number, height: number): Uint8Array {
  const gray = new Uint8Array(wide * high * 4);
  alpha.forEach((value, p) => { gray.fill(value, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; });
  let now: Parameters<typeof resampleRgbaCatmullRom>[0] = { width: wide, height: high, data: gray };
  // The resampler looks at four pixels, so a large step down goes by halves.
  while (now.width > width * 2 || now.height > height * 2) now = resampleRgbaCatmullRom(now, Math.max(width, Math.ceil(now.width / 2)), Math.max(height, Math.ceil(now.height / 2)));
  const { data } = resampleRgbaCatmullRom(now, width, height), cover = new Uint8Array(width * height);
  for (let p = 0; p < cover.length; p += 1) cover[p] = data[p * 4]!;
  return cover;
}

export const appPorts = (canPaint: boolean): ChainPorts => ({
  // Only where the shell has a box for programs.
  ...(programBoxPort() ? { program: programPort(programBoxPort()!) } : {}),
  ask: (one, signal) => atEngine(() => engineAsk(one, signal)),
  ...(canPaint ? { paint: (one, signal) => atEngine(() => enginePaint(one, signal)) } : {}),
  async cutout({ data, height, width }, signal) {
    const found = await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { signal });
    if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
    return coverAt(found, width, height);
  },
  async fill({ data, height, width }, roles, signal) {
    // Copies: the worker takes the buffers with it, and the picture is still needed here.
    const made = await runSelectionFillWorker(createSelectionFillWorker, { kind: 'texture', region: { x: 0, y: 0, w: width, h: height }, pixels: data.slice(), state: new Uint8Array(roles) }, { signal });
    signal.throwIfAborted();
    return made.kind === 'ok' ? { width, height, data: made.pixels as Uint8ClampedArray<ArrayBuffer> } : null;
  },
});

/** A document as it looks, in full size; null when the canvas cannot say. */
export async function readDocument(document: Document, signal: AbortSignal): Promise<Pixels | null> {
  const renderer = shopReadyPort()?.renderer() ?? null;
  if (!renderer || renderer.isContextLost()) return null;
  const read = await readPixelOnlyDocumentOutput('flatten', document, (one) => renderer.readCompositePixelsSrgbAsync(one, signal));
  return read && !signal.aborted ? { width: read.width, height: read.height, data: new Uint8ClampedArray(read.data) } : null;
}

/** The open photo as it looks now; null when it is not the one in front any more, or changed while it was read. */
export async function readOpenPhoto(documentId: string, signal: AbortSignal): Promise<OpenPhoto | null> {
  flushPendingRasterCommit();
  await awaitPendingFullResolutionUpgrade(documentId);
  const { document } = useEditorStore.getState();
  if (!document || document.id !== documentId) return null;
  const pixels = await readDocument(document, signal);
  return pixels && useEditorStore.getState().document === document ? { document, pixels } : null;
}
