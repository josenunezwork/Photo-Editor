/** What the photo tools behind the bar may call in the Mac app: Claude and the image model through the engine, and the cut-out model of the shell. */
import { NoAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { cutOutAside } from '@/lib/automation/cutTool/cutOutAside';
import { chainCan, engineAsk, enginePaint, type ChainCan } from '@/lib/automation/generalImage/chainClient';
import { resampleRgbaCatmullRom } from '@/lib/automation/generalImage/detailTransfer';
import { awaitPendingFullResolutionUpgrade } from '@/lib/image/fullResolution';
import { readPixelOnlyDocumentOutput } from '@/lib/pixelOutput';
import { getPlatformHost } from '@/lib/platform/host/platformHost';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { flushPendingRasterCommit, useEditorStore } from '@/state/editorStore';
import { nativeSegment, type NativeMask } from '@/ui/canvas/segmentation-lazy/desktopNativeSegmentation';
import { samCutFinder } from '@/ui/canvas/segmentation-lazy/samCutFinder';

const NOTHING: ChainCan = { ask: false, paint: false, say: '' };

/** Only where the shell has the cut-out model: in the web app, and before the engine answers, a wish goes the plain way. */
export async function photoToolsCan(signal: AbortSignal): Promise<ChainCan> {
  const status = await getPlatformHost().models?.status({});
  return status?.ok && status.value.available.includes('isnet') ? chainCan(signal) : NOTHING;
}

/** The model's soft mask at the size of the photo, brought there as the runner does it (`localTools` in desktop/scripts/askHarness/chainPorts.ts). */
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

export const photoPorts = async (canPaint: boolean): Promise<ToolPorts> => ({
  ask: engineAsk, sam: await samCutFinder(), cut: cutOutAside(),
  ...(canPaint ? { paint: enginePaint } : {}),
  async cutout({ data, height, width }, signal) {
    const found = await nativeSegment('isnet', { width, height, rgba: new Uint8Array(data) }, { signal });
    if (!found) throw new NoAnswer('The cut-out model on this Mac did not answer.');
    return coverAt(found, width, height);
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
