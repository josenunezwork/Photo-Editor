import { useEffect, useRef } from 'react';
import { layerDocumentBounds } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import type { PromptThing } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import { hasVisibleTextOnPhoto, readAskAreaPhotoWithoutText, type AskAreaPhotoRevision } from './askAreaPhotoRead';
import { ASK_AREA_PICK_SAMPLE_EDGE, askAreaPickSampleKey, askAreaSelectorEnvironment } from './askAreaSegmentation';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { expectAskAreaThings, getAskAreaThings, nameAskAreaThings, setAskAreaThings } from './askAreaThings';

/** Where words stand on the photo, in shares of it: letters are none of its things. */
const wordsOn = ({ layers, width, height }: Pick<Document, 'layers' | 'width' | 'height'>): PromptThing['box'][] => layers
  .filter(layer => layer.type === 'raster' && layer.text && layer.visible)
  .map(layer => { const { x, y, w, h } = layerDocumentBounds(layer); return { left: x / width, top: y / height, width: w / width, height: h / height }; });

/** The rest before a look: a moment after the photo has opened, longer after an edit, so strokes never wait beside one. */
const REST_MS = { opened: 500, edited: 1_500, pressed: 700 } as const;

/**
 * Looks once for the things in the open photo while Ask is open, quietly and on this device: only when the finder's
 * model is already here (it never downloads and never asks), never while a button is held or the photo is scrolled.
 * An interrupted look goes on where it stopped. `photo` is null while there is nothing to look at.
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
    const withoutText = hasVisibleTextOnPhoto(photoRef.current);
    const sampleKey = withoutText ? `${askAreaPickSampleKey({ documentId: id, revision })}:notext` : askAreaPickSampleKey({ documentId: id, revision });
    let timer: number | undefined, running: AbortController | null = null, held = false, done = false, encoded = false;
    /** True once the look needs no other: it has its answer, or this device can give none. */
    const look = async (signal: AbortSignal): Promise<boolean> => {
      if (!encoded) {
        const { warmAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
        if (signal.aborted) return false;
        const rev = { documentId: id, revision };
        const readFrame = () => withoutText
          ? readAskAreaPhotoWithoutText(rev, ASK_AREA_PICK_SAMPLE_EDGE, () => null).then((p) => p ?? readRef.current(rev))
          : readRef.current(rev);
        encoded = await warmAskObjectSelector({ sampleKey, read: readFrame, signal });
        if (!encoded) return true;
      }
      const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
      // When text layers were hidden from the encoded frame, pass no word exclusions so things behind letters stay whole.
      const found = await promptSegmentationClient().things({ sampleKey, words: withoutText ? [] : photoRef.current ? wordsOn(photoRef.current) : [], signal });
      if (signal.aborted) return false;
      if (found.ok) setAskAreaThings({ documentId: id, revision, docWidth: width, docHeight: height, width: found.value.width, height: found.value.height,
        list: nameAskAreaThings(found.value.things, found.value.width, found.value.height) });
      return true;
    };
    const pause = () => { window.clearTimeout(timer); running?.abort(); running = null; };
    const lookAfter = (rest: number) => {
      pause();
      if (done || held) return;
      timer = window.setTimeout(() => {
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
