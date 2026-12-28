/** The soft background on the open photo: a layer over it, clear where the photo stays sharp. */
import { transferableRgbaBuffer } from '@/lib/pixelOps/rgbaImage';
import { createRasterLayer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { freeLayerName, installPixels, type KeptPixels } from '@/ui/canvas/restore-old-photo-lazy/keptPixels';
import { createLayersOverPhoto } from '@/ui/canvas/restore-old-photo-lazy/layersOverPhoto';
import { readWhole } from '@/ui/canvas/restore-old-photo-lazy/photoAsSeen';
import { readOpenPhoto } from '@/ui/canvas/restore-old-photo-lazy/readOpenPhoto';

import type { BlurReply, BlurRequest, BlurSettings, DrawnBlur } from './backgroundBlur.worker';
import { BACKGROUND_BLUR_COPY as COPY } from './backgroundBlurCopy';

export interface BlurOnPhoto {
  /** Where the thing stands, as a share of the height from the top; null when nothing tells. And its middle, as a share of the width. */
  readonly line: number | null;
  readonly middle: number;
  readonly draw: (settings: BlurSettings) => void;
  /** Shows the photo with the blur, or as it was. */
  readonly show: (isBlurred: boolean) => void;
  /** One step of History. Returns why there is none. */
  readonly keep: () => string | null;
}

interface Hears {
  /** The blur for these settings is there in the photo's own size: from now on it can be kept. */
  readonly onReady: (settings: BlurSettings) => void;
  readonly onTrouble: (reason: string) => void;
}

/** Reads the photo and begins; or says why it cannot. When `signal` ends, all that was not kept is gone. */
export async function openBlurOnPhoto(actions: CanvasActions, { data: sharp, height, width }: Selection, signal: AbortSignal, { onReady, onTrouble }: Hears): Promise<BlurOnPhoto | string> {
  const read = await readOpenPhoto(COPY, signal, async (compositor, photo) => {
    const whole = await readWhole(compositor, photo, signal);
    return whole && { photo, whole };
  }).catch(() => COPY.unread), { resourceBridge: bridge } = useEditorStore.getState();
  if (typeof read === 'string' || !bridge || signal.aborted) return typeof read === 'string' ? read : COPY.unread;
  const { photo, whole } = read, { document } = photo;
  if (whole.width !== width || whole.height !== height) return COPY.changed;

  const over = createLayersOverPhoto(actions, photo, bridge, COPY, onTrouble), name = freeLayerName(document, COPY.title);
  const worker = new Worker(new URL('./backgroundBlur.worker.ts', import.meta.url), { type: 'module' });
  /** What was asked for last, and what lies on the graphics card. */
  let asked: BlurSettings = { amount: 0, line: null }, turn = 0, laid: (DrawnBlur & { readonly pixels: KeptPixels }) | null = null, isHidden = false, laying = Promise.resolve();
  const ask = (request: BlurRequest, transfer: Transferable[] = []) => worker.postMessage(request, transfer);
  const show = () => { if (laid && !isHidden) over.show([laid.pixels.layer]); else over.clear(); };
  const lay = async (drawn: DrawnBlur): Promise<void> => {
    // While this one waited, the slider may have gone back to nothing.
    if (signal.aborted || asked.amount === 0) return;
    const { columns, rgba, rows } = drawn;
    const pixels: KeptPixels = { bytes: rgba.byteLength, columns, rows, lay: () => rgba, layer: createRasterLayer({ name, sourceSize: { w: columns, h: rows }, width, height, offset: { x: 0, y: 0 } }) };
    const isDone = await installPixels(pixels, bridge, signal);
    if (!isDone || signal.aborted || asked.amount === 0) {
      if (isDone) over.drop([pixels]); else if (!signal.aborted) onTrouble(COPY.failed);
      return;
    }
    const before = laid;
    laid = { ...drawn, pixels };
    show();
    if (before) over.drop([before.pixels]);
    if (drawn.isWhole && drawn.id === turn) onReady(asked);
  };
  signal.addEventListener('abort', () => {
    worker.terminate();
    over.clear();
    if (laid) over.drop([laid.pixels]);
  }, { once: true });

  const found = await new Promise<Extract<BlurReply, { kind: 'read' }> | string>((resolve) => {
    const fail = () => { resolve(COPY.failed); if (!signal.aborted) onTrouble(COPY.failed); };
    signal.addEventListener('abort', () => resolve(COPY.failed), { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data: reply }: MessageEvent<BlurReply>) => {
      if (reply.kind === 'read') resolve(reply);
      else if (reply.kind === 'drawn') laying = laying.then(() => lay(reply.drawn));
      else if (reply.kind === 'empty') resolve(COPY.noBackground);
      else fail();
    };
    const rgba = new Uint8Array(transferableRgbaBuffer(whole.data, true)), kept = sharp.slice();
    ask({ kind: 'read', width, height, rgba, sharp: kept }, [rgba.buffer, kept.buffer]);
  });
  if (typeof found === 'string') return found;

  return {
    line: found.line,
    middle: found.middle,
    draw(settings) {
      asked = settings;
      turn += 1;
      if (settings.amount > 0) { ask({ kind: 'draw', id: turn, settings }); return; }
      over.clear();
      if (laid) over.drop([laid.pixels]);
      laid = null;
    },
    show(isBlurred) {
      isHidden = !isBlurred;
      show();
    },
    keep() {
      if (!laid?.isWhole || laid.id !== turn) return COPY.failed;
      const refusal = over.keep([laid.pixels.layer], [laid.pixels]);
      // It belongs to the document now.
      if (!refusal) laid = null;
      return refusal;
    },
  };
}
