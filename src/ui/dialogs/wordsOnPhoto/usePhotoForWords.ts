import { useEffect, useState } from 'react';

import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { readCalmMap, withPeople, type CalmMap, type PeoplePlanes } from '@/lib/text/wordsOnPhoto/calmMap';
import { inksFromPhoto } from '@/lib/text/wordsOnPhoto/wordsInk';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

/** Large enough to see where a photo is calm, and small enough to be read at once. */
const SAMPLE_EDGE = 768;
/** The words wait this long for the look for people. When it takes longer they come without it, and move if somebody is under them. */
const PATIENCE_MS = 2500;

export interface PhotoForWords {
  /** Null where the photo cannot be read. */
  readonly calm: CalmMap | null;
  /** Colors of the photo that words can take. */
  readonly inks: readonly string[];
}

let runtime: Promise<LocalSegmentationRuntime> | null = null;
const peopleModel = () => runtime ??= import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')
  .then((module) => new module.LocalSegmentationRuntime()).catch((error: unknown) => { runtime = null; throw error; });

async function findPeople({ data, height, width }: ScopeSourceData, signal: AbortSignal): Promise<PeoplePlanes> {
  const [{ readPhotoPeople }, model] = await Promise.all([import('@/ui/canvas/segmentation-lazy/photoPeople'), peopleModel()]);
  const { looks } = await readPhotoPeople({ height, rgba: data, width }, (square) => model.classScores(square, signal));
  // Whoever shows in one of the looks is there.
  const inAny = (plane: 'living' | 'person') => looks.map((look) => look[plane]).reduce((one, other) => one.map((value, cell) => Math.max(value, other[cell]!)));
  const person = inAny('person');
  return { living: inAny('living'), person, side: Math.sqrt(person.length) };
}

/** A small copy of the photo as soon as there is one, then what words need to know about it. Null until it is known. */
export function usePhotoForWords(document: Document, open: boolean): { readonly reading: PhotoForWords | null; readonly sample: ScopeSourceData | null } {
  const [sample, setSample] = useState<ScopeSourceData | null>(null);
  const [reading, setReading] = useState<PhotoForWords | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    let patience = 0;
    const read = async () => {
      const photo = await useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync?.(SAMPLE_EDGE, signal).catch(() => null) ?? null;
      if (signal.aborted) return;
      setSample(photo);
      if (!photo) { setReading({ calm: null, inks: [] }); return; }
      const inks = inksFromPhoto(await pictureMainColors({ ...photo, data: new Uint8ClampedArray(photo.data) }).catch(() => []));
      if (signal.aborted) return;
      const taken = document.layers.filter((layer) => (layer.text || layer.vector) && layerHasVisibleAncestry(document, layer)).map(layerContentBounds);
      const calm = readCalmMap(photo, document, taken);
      const show = (people: PeoplePlanes | null) => { if (!signal.aborted) setReading({ calm: people ? withPeople(calm, people) : calm, inks }); };
      patience = window.setTimeout(() => show(null), PATIENCE_MS);
      const people = await findPeople(photo, signal).catch(() => null);
      window.clearTimeout(patience);
      show(people);
    };
    void read();
    return () => { controller.abort(); window.clearTimeout(patience); };
  }, [document, open]);
  return { reading, sample };
}
