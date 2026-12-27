import { useEffect, useRef } from 'react';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import type { PromptThing } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import type { AskAreaPhotoRevision } from './askAreaPhotoRead';
import { askAreaPickSampleKey, askAreaSelectorEnvironment } from './askAreaSegmentation';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { clearAskMarkedArea, resolveActiveAskArea } from './askAreaState';
import { ASK_AREA_THINGS_MOST, askAreaThingsInMark, expectAskAreaThings, getAskAreaThings, nameAskAreaThings, setAskAreaThings, type AskAreaPhotoThings, type AskAreaThing } from './askAreaThings';
import { askAreaChange, askAreaPlane, followAskAreaThings, isSameToTheRow, recallAskAreaRow, rememberAskAreaRow, shownAskAreaRow, type AskAreaPlane } from './askAreaThingsFollow';

/** Where words stand on the photo, in shares of it: letters are none of its things. */
const wordsOn = ({ layers, width, height }: Pick<Document, 'layers' | 'width' | 'height'>): PromptThing['box'][] => layers
  .filter(layer => layer.type === 'raster' && layer.text && layer.visible)
  .map(layer => { const { x, y, w, h } = layerDocumentBounds(layer); return { left: x / width, top: y / height, width: w / width, height: h / height }; });

/** The rest before a look: a moment after the photo has opened, longer after an edit, so strokes never wait beside one. */
const REST_MS = { opened: 500, edited: 1_000, pressed: 700 } as const;

/** The editor is working on the photo, or an effect is being set: a look now would only slow that down. */
const isEditorWorking = () => useEditorStore.getState().effectDraft !== null || window.document.querySelector('#canvas-workspace[aria-busy="true"]') !== null;

/** Shows a row. A thing the person had marked and that is on the photo no longer is not marked any more either. */
function showThings(next: AskAreaPhotoThings, changed: ReadonlySet<AskAreaThing>): void {
  const before = getAskAreaThings(), { document } = useEditorStore.getState();
  if (before && document?.id === next.documentId && changed.size > 0) {
    const mark = resolveActiveAskArea(document), ids = new Set(next.list.map(({ id }) => id));
    const marked = mark.source === 'ask' && mark.featheredMask ? [...askAreaThingsInMark(before, mark.featheredMask)] : [];
    if (marked.length > 0 && marked.every(thing => changed.has(thing) && !ids.has(thing.id))) clearAskMarkedArea(document);
  }
  setAskAreaThings(next);
}

/**
 * Looks for the things in the open photo while Ask is open, quietly and on this device: only when the finder's
 * model is already here (it never downloads and never asks), never while a button is held or the photo is scrolled.
 * An interrupted look goes on where it stopped. After an edit it looks again only when something under a thing changed
 * or something as large as one came (askAreaThingsFollow.ts); the row that shows stays until then. `photo` is null while there is nothing to look at.
 */
export function useAskAreaThingsLook(photo: Pick<Document, 'id' | 'revision' | 'width' | 'height' | 'layers'> | null, read: (photo: AskAreaPhotoRevision) => Promise<PixelBuffer | null>): void {
  const readRef = useRef(read), photoRef = useRef(photo);
  readRef.current = read;
  photoRef.current = photo;
  // A model that has just arrived is one more reason to look.
  const arriving = useAskAreaSelectorDownload() !== null;
  const { id, revision, width, height } = photo ?? { id: null, revision: 0, width: 0, height: 0 };
  useEffect(() => {
    if (id === null || arriving || !askAreaSelectorEnvironment()) return undefined;
    const before = getAskAreaThings();
    if (before?.documentId === id && before.revision === revision) return undefined;
    const sampleKey = askAreaPickSampleKey({ documentId: id, revision });
    let timer: number | undefined, running: AbortController | null = null, held = false, done = false, encoded = false, plane: AskAreaPlane | null = null;
    /** True once the look needs no other: it has its answer, or this device can give none. */
    const look = async (signal: AbortSignal): Promise<boolean> => {
      if (!plane) {
        const pixels = await readRef.current({ documentId: id, revision });
        if (signal.aborted) return false;
        plane = pixels && askAreaPlane(pixels);
      }
      const shown = shownAskAreaRow(before), of = { documentId: id, revision, docWidth: width, docHeight: height };
      const change = plane && shown?.things.documentId === id && shown.things.docWidth === width && shown.things.docHeight === height ? askAreaChange(shown, plane) : null;
      // After Undo and Redo the photo is one that has a row already.
      const known = plane && recallAskAreaRow(id, width, height, plane) || (isSameToTheRow(change) ? shown : null);
      if (known) {
        showThings({ ...known.things, revision }, change?.things ?? new Set());
        return true;
      }
      if (!encoded) {
        const { warmAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
        if (signal.aborted) return false;
        encoded = await warmAskObjectSelector({ sampleKey, read: () => readRef.current({ documentId: id, revision }), signal });
        if (!encoded) return true;
      }
      const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
      const found = await promptSegmentationClient().things({ sampleKey, words: photoRef.current ? wordsOn(photoRef.current) : [], signal });
      if (signal.aborted) return false;
      if (found.ok) {
        const named = nameAskAreaThings(found.value.things), { width: across, height: down } = found.value;
        const list = shown && change && shown.things.width === across && shown.things.height === down ? followAskAreaThings(shown.things.list, change.things, named, ASK_AREA_THINGS_MOST) : named;
        const things = { ...of, width: across, height: down, list };
        showThings(things, change?.things ?? new Set());
        if (plane) rememberAskAreaRow({ things, plane });
      }
      return true;
    };
    const pause = () => { window.clearTimeout(timer); running?.abort(); running = null; };
    const lookAfter = (rest: number) => {
      pause();
      if (done || held) return;
      timer = window.setTimeout(() => {
        if (isEditorWorking()) { lookAfter(REST_MS.pressed); return; }
        const own = running = new AbortController();
        look(own.signal).catch(() => true).then((over) => {
          if (own.signal.aborted) return;
          running = null;
          done = over;
          if (over) expectAskAreaThings(null);
        });
      }, rest);
    };
    // The row keeps its place from the first moment on, but only where the finder's model is.
    let here = true;
    if (before?.documentId !== id) {
      void import('@/ui/canvas/segmentation-lazy/promptSegmentationClient').then(({ promptSegmentationClient }) => promptSegmentationClient().isCached())
        .then((cached) => { if (here && !done && cached) expectAskAreaThings(id); }).catch(() => undefined);
    }
    const onDown = () => { held = true; pause(); };
    const onUp = () => { held = false; lookAfter(REST_MS.pressed); };
    const onWheel = () => { if (running) lookAfter(REST_MS.pressed); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    lookAfter(before?.documentId === id ? REST_MS.edited : REST_MS.opened);
    return () => {
      here = false;
      pause();
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      window.removeEventListener('wheel', onWheel, true);
    };
  }, [arriving, height, id, revision, width]);
}
