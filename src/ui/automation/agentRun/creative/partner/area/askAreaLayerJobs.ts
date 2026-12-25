import { layerHasPaint } from '@/lib/layer/layerContentBounds';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import { putBehindRefusal } from '@/lib/shell/putBehindRequest';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import { ASK_AREA_COPY } from './askAreaCopy';
import { clearAskMarkedArea } from './askAreaState';

/**
 * What the mark's menu does to the layers by itself, with no words and nothing sent: Cut Out and Put Behind. Each is
 * the editor's own command on the marked outline, one step in History, and the mark goes with it.
 */

/** Words, a shape or a smaller picture laid on the photo. A layer as large as the photo is a part of it, such as a retouch. */
function liesOnPhoto(document: Document, layer: Layer): boolean {
  if (putBehindRefusal(document, layer) !== undefined || layer.type !== 'raster') return false;
  if (layer.text || layer.vector) return true;
  const { x, y, w, h } = layerDocumentBounds(layer);
  return !(x <= 1 && y <= 1 && x + w >= document.width - 1 && y + h >= document.height - 1) && layerHasPaint(layer);
}

/** What Put Behind would move: the chosen layer when it lies on the photo, else the topmost that does. */
export function layerOnPhoto(document: Document): Layer | null {
  const all = document.layers.filter((layer) => liesOnPhoto(document, layer));
  return all.find(({ id }) => id === document.activeLayerId) ?? all.at(-1) ?? null;
}

/** Shows only what is marked. The rest hides behind a mask on the photo's own layer. False after saying why not. */
export async function cutOutMarked(marked: Float32Array | Selection, notify: ShowNotification | undefined): Promise<boolean> {
  const before = useEditorStore.getState();
  const { document, resourceBridge } = before;
  if (!document || !resourceBridge) return false;
  const refuse = (words: string) => { notify?.(words, 'refused'); return false; };
  const { height, width } = document, canvas = shopReadyPort(), renderer = canvas?.renderer() ?? null;
  const { findPhotoMaskTarget } = await import('@/ui/canvas/photoMask');
  let subject = marked;
  if (subject instanceof Float32Array) {
    if (renderer) {
      // On nothing every bit of old ground shows, and so does the shape of a word that lay on the thing once it is moved.
      const over = layerOnPhoto(document), { signal } = new AbortController();
      if (over) subject = await (await import('@/ui/canvas/put-behind-lazy/thingUnderPress')).markedInFront(document, over, subject, renderer, signal, null);
      else subject = await (await import('@/ui/canvas/put-behind-lazy/inFrontEdge')).edgeFromPhoto(subject, renderer.captureCompositeSample({ ...document, selection: null }, Math.max(width, height)), null, signal);
    }
    canvas?.markDirty();
    subject = createSelectionFromNormalizedMask(width, height, subject);
  }
  const target = findPhotoMaskTarget(document, subject, renderer, refuse);
  if (!target) return false;
  await target.readyEdges?.();
  if (useEditorStore.getState().document !== document) return refuse(ASK_AREA_COPY.menuPhotoChanged);
  if (!before.replaceLayerBackground(document, resourceBridge, subject, null, target, ASK_AREA_COPY.menuCutOut)) return refuse(ASK_AREA_COPY.menuNotDone);
  finish(ASK_AREA_COPY.menuCutOutDone, notify, before);
  return true;
}

/** Lets what is marked stand in front of the layer, wherever that is moved. False after saying why not. */
export async function putBehindMarked(layer: Layer, marked: Float32Array, notify: ShowNotification | undefined): Promise<boolean> {
  const before = useEditorStore.getState();
  const { document } = before, canvas = shopReadyPort(), renderer = canvas?.renderer();
  const refuse = (words: string) => { notify?.(words, 'refused'); return false; };
  if (!document || !renderer) return refuse(ASK_AREA_COPY.menuNotDone);
  const { markedInFront } = await import('@/ui/canvas/put-behind-lazy/thingUnderPress');
  const data = await markedInFront(document, layer, marked, renderer, new AbortController().signal);
  canvas?.markDirty();
  if (useEditorStore.getState().document !== document) return refuse(ASK_AREA_COPY.menuPhotoChanged);
  if (!before.putLayerBehind(layer.id, { width: document.width, height: document.height, data })) return refuse(ASK_AREA_COPY.menuNotDone);
  finish(ASK_AREA_COPY.menuPutBehindDone(layer.name), notify, before);
  return true;
}

function finish(words: string, notify: ShowNotification | undefined, before: ReturnType<typeof useEditorStore.getState>): void {
  clearAskMarkedArea(useEditorStore.getState().document);
  showDocumentEditSuccess(notify, words, before);
}
