import { useEffect, useRef } from 'react';
import type { PixelBuffer } from '@/tools/select/fuzzy';
import { askAreaPickSampleKey, askAreaSelectorEnvironment } from './askAreaSegmentation';
import { useAskAreaSelectorDownload } from './askAreaSelectorDownload';
import { expectAskAreaThings, getAskAreaThings, nameAskAreaThings, setAskAreaThings } from './askAreaThings';

/** The rest before a look: a moment after the photo has opened, longer after an edit, so strokes never wait beside one. */
const REST_MS = { opened: 500, edited: 1_500, pressed: 700 } as const;

/**
 * Looks once for the things in the open photo while Ask is open, quietly and on this device: only when the finder's
 * model is already here (it never downloads and never asks), never while a button is held or the photo is scrolled.
 * An interrupted look goes on where it stopped. `photo` is null while there is nothing to look at.
 */
export function useAskAreaThingsLook(photo: { readonly id: string; readonly revision: number; readonly width: number; readonly height: number } | null, read: () => PixelBuffer | null): void {
  const readRef = useRef(read);
  readRef.current = read;
  // A model that has just arrived is one more reason to look.
  const arriving = useAskAreaSelectorDownload() !== null;
  const { id, revision, width, height } = photo ?? { id: null, revision: 0, width: 0, height: 0 };
  useEffect(() => {
    if (id === null || arriving || !askAreaSelectorEnvironment()) return undefined;
    const before = getAskAreaThings();
    if (before?.documentId === id && before.revision === revision) return undefined;
    const sampleKey = askAreaPickSampleKey({ documentId: id, revision });
    let timer: number | undefined, running: AbortController | null = null, held = false, done = false, encoded = false;
    /** True once the look needs no other: it has its answer, or this device can give none. */
    const look = async (signal: AbortSignal): Promise<boolean> => {
      if (!encoded) {
        const { warmAskObjectSelector } = await import('@/ui/canvas/segmentation-lazy/askObjectSelector');
        if (signal.aborted) return false;
        encoded = await warmAskObjectSelector({ sampleKey, read: () => readRef.current(), signal });
        if (!encoded) return true;
      }
      const { promptSegmentationClient } = await import('@/ui/canvas/segmentation-lazy/promptSegmentationClient');
      const found = await promptSegmentationClient().things({ sampleKey, signal });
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
