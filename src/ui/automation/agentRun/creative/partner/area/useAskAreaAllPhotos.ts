import { useEffect, useState } from 'react';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useGiveEditStore, type AllPhotosRequest } from '@/state/giveEditStore';
import type { PromptFrame } from '@/ui/canvas/segmentation-lazy/promptSegmentationProtocol';
import { ASK_AREA_MOSTLY_PHOTO, askAreaMarkCoverage } from './askAreaClickedPart';
import { askAreaRingPathData, traceAskAreaContourRings } from './askAreaContourPath';
import { askAreaMarkRoot, clearAskMarkedArea } from './askAreaState';

/** The finder reads a photo at most this long. */
const LOOK_EDGE = 1024;
/** The least of a photo a thing covers that could be known again in another one, as in sameThingLook.ts. */
const LEAST_COVERAGE = 0.002;
/** A mark that is still being made changes sooner than this. */
const REST_MS = 120;

const ASK: AllPhotosRequest['ask'] = {
  outlinePath: (cells, side, width, height) => traceAskAreaContourRings(cells, side, side, width, height).map((ring) => askAreaRingPathData(ring, null)).join(''),
  recolor: async (color, photo, mark, signal) => {
    const [{ askPreparationWorkerClient }, { readSubjectRecolor }, { mapCreativeAssignmentTreatmentV1 }] = await Promise.all([import('@/ui/canvas/agent/partner/askPreparationWorkerClient'),
      import('@/lib/automation/agent/creativePartner/regions/subjectRecolor'), import('@/lib/automation/agent/creativePartner/treatmentMapping')]);
    const words = readSubjectRecolor(`make this ${color}`), made = words && await askPreparationWorkerClient.prepareRecolor(words, photo, mark, signal, true);
    const node = made && mapCreativeAssignmentTreatmentV1(made.operation, createId('effect'));
    return node ? { node, coverage: made.alpha8 } : null;
  },
  // The everyday amount of intentCompiler.ts, 0.6 % of the short edge, in units of a photo 1500 pixels long.
  blur: async ({ height, width }) => {
    const [{ scaleCreativeAssignmentNodeV1 }, { mapCreativeAssignmentTreatmentV1 }] = await Promise.all([import('@/lib/automation/agent/creativePartner/documentUnits'),
      import('@/lib/automation/agent/creativePartner/treatmentMapping')]);
    const node = mapCreativeAssignmentTreatmentV1({ kind: 'gaussian-blur', stdDevMilliPixels: Math.min(24_000, Math.max(6_000, Math.round(Math.min(width, height) * 6))) }, createId('effect'));
    if (node) scaleCreativeAssignmentNodeV1(node, Math.max(width, height) / 1500);
    return node;
  },
  clearMark: () => { clearAskMarkedArea(useEditorStore.getState().document); },
};

/** The photo as the person sees it, small. */
function photoFrame(document: Document): PromptFrame | null {
  const canvas = shopReadyPort(), pixels = canvas?.renderer()?.captureCompositeSample({ ...document, selection: null }, LOOK_EDGE);
  if (!canvas || !pixels) return null;
  canvas.markDirty();
  const { data, height, width } = pixels;
  return { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) };
}

/**
 * Opens In All Photos for the mark, or null while it cannot be offered: the photo needs others beside it in a project,
 * this device the finder's model (nothing is downloaded for it), and the mark a thing. A person is never looked for, so
 * a mark that is mostly one gets no such row. `document` is null while the mark's menu is not there.
 */
export function useAskAreaAllPhotos(document: Document | null, mask: Float32Array | null): (() => void) | null {
  const placeOf = useGiveEditStore((state) => state.placeOf);
  /** The mark that is known to be a thing. */
  const [thing, setThing] = useState<Float32Array | null>(null);
  // Its outline gets better a moment after it was made; it is the same mark then, and the row stays.
  const documentId = document?.id ?? null, mark = askAreaMarkRoot(mask);
  const isAskable = documentId !== null && mark !== null && thing !== mark && placeOf(documentId) !== null;
  useEffect(() => {
    if (!isAskable || !mark) return undefined;
    const stop = new AbortController(), { signal } = stop;
    const ask = async () => {
      const share = askAreaMarkCoverage(mark);
      if (share < LEAST_COVERAGE || share > ASK_AREA_MOSTLY_PHOTO) return;
      const [{ promptSegmentationClient }, { outlineOfMask }] = await Promise.all([import('@/ui/canvas/segmentation-lazy/promptSegmentationClient'), import('@/lib/segmentation/photoThings')]);
      const client = promptSegmentationClient();
      if (!await client.isCached() || signal.aborted) return;
      const { document: photo } = useEditorStore.getState();
      const frame = photo && photo.id === documentId && photo.width * photo.height === mark.length ? photoFrame(photo) : null;
      if (!photo || !frame) return;
      const looked = await client.somebody({ frame, outline: outlineOfMask(mark, photo.width, photo.height), signal });
      if (looked.ok && !looked.value && !signal.aborted) setThing(mark);
    };
    const timer = setTimeout(() => { void ask().catch(() => undefined); }, REST_MS);
    return () => { clearTimeout(timer); stop.abort(); };
  }, [documentId, isAskable, mark]);
  if (documentId === null || mask === null || thing !== mark) return null;
  return () => {
    const { document: photo } = useEditorStore.getState(), place = placeOf(documentId), frame = photo && photoFrame(photo);
    if (photo && place && frame) useGiveEditStore.setState({ allPhotos: { projectId: place.projectId, photoId: place.photoId, frame, mark: { width: photo.width, height: photo.height, mask }, ask: ASK } });
  };
}
