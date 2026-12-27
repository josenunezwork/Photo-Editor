import { useEffect, useState } from 'react';

import {
  faceGridIsProductMarkV1,
  faceMatteCoverageV1,
  personMatteShareV1,
  PRODUCT_MARK_FACE_MATTE_MAX_V1,
  upsampleFaceConfidenceGridAlpha8V1,
  type FaceConfidenceGridV1,
} from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { readCalmMap, withFindings, type CalmMap, type PhotoBox, type PhotoFindings } from '@/lib/text/wordsOnPhoto/calmMap';
import { inksFromPhoto } from '@/lib/text/wordsOnPhoto/wordsInk';
import type { Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import type { ScopeSourceData } from '@/state/layerResourceBridge';
import { pictureMainColors } from '@/ui/canvas/hooks/documentColors';

/** Large enough to see where a photo is calm, and small enough to be read at once. */
const SAMPLE_EDGE = 768;
/** Minimum selfie body-matte coverage before running the tiled face-finder fallback for small/distant people. */
const DISTANT_PERSON_MATTE_MIN = 0.03;

export interface PhotoForWords {
  /** Null where the photo cannot be read. */
  readonly calm: CalmMap | null;
  /** Colors of the photo that words can take. */
  readonly inks: readonly string[];
}

async function findSubjectAndFaces(
  { data, height, width }: ScopeSourceData,
  document: Document,
  signal: AbortSignal,
): Promise<PhotoFindings> {
  const { runFindPrivateFacesWorker, runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  const rgba = new Uint8Array(data);
  const seen: { faceGrid: FaceConfidenceGridV1 | null; personMatte: Uint8Array | null } = { faceGrid: null, personMatte: null };
  const cutout = await runSubjectCutoutWorker(
    { width, height, rgba, documentId: document.id },
    signal,
    (fg) => { seen.faceGrid = fg; },
    undefined,
    undefined,
    (pm) => { seen.personMatte = pm; },
  ).catch(() => null);
  if (signal.aborted) return {};
  const { faceGrid, personMatte } = seen;
  const isProductMark = Boolean(
    faceGrid && faceGrid.portraitEvidence === false && cutout !== null
    && faceMatteCoverageV1(faceGrid, width, height, personMatte) <= PRODUCT_MARK_FACE_MATTE_MAX_V1
    && faceGridIsProductMarkV1(faceGrid, width, height, cutout.alpha, personMatte),
  );
  const faceAlpha = faceGrid && !isProductMark ? upsampleFaceConfidenceGridAlpha8V1(faceGrid, width, height) : null;
  const faces: PhotoBox[] = [];
  // Only run the tiled face finder when the selfie model sees person evidence but missed a small/distant face.
  if (!faceAlpha && personMatteShareV1(personMatte) >= DISTANT_PERSON_MATTE_MIN) {
    const found = await runFindPrivateFacesWorker({ width, height, rgba }, document.width, document.height, signal).catch(() => []);
    for (const candidate of found) {
      faces.push({ x: candidate.rect.x, y: candidate.rect.y, w: candidate.rect.w, h: candidate.rect.h });
    }
  }
  return {
    subject: cutout ? { width, height, alpha: cutout.alpha } : null,
    person: personMatte ? { width, height, alpha: personMatte } : null,
    faceMask: faceAlpha ? { width, height, alpha: faceAlpha } : null,
    faces,
  };
}

/** A small copy of the photo for `seeSample`, then what words need to know about it for `see`: at once by its calm places, and again when people and things are found. */
export async function readPhotoForWords(
  document: Document, signal: AbortSignal, see: (reading: PhotoForWords) => void, seeSample?: (sample: ScopeSourceData | null) => void,
): Promise<void> {
  const photo = await useEditorStore.getState().resourceBridge?.captureCompositeSampleAsync?.(SAMPLE_EDGE, signal).catch(() => null) ?? null;
  if (signal.aborted) return;
  seeSample?.(photo);
  if (!photo) { see({ calm: null, inks: [] }); return; }
  const inks = inksFromPhoto(await pictureMainColors({ ...photo, data: new Uint8ClampedArray(photo.data) }).catch(() => []));
  if (signal.aborted) return;
  const taken = document.layers.filter((layer) => (layer.text || layer.vector) && layerHasVisibleAncestry(document, layer)).map(layerContentBounds);
  const calm = readCalmMap(photo, document, taken);
  // Show words immediately from the calm map so there is no blank wait, then refine once when subject/face findings arrive.
  see({ calm, inks });
  const findings = await findSubjectAndFaces(photo, document, signal).catch(() => null);
  if (!signal.aborted && findings && (findings.faceMask || (findings.faces && findings.faces.length > 0) || findings.person || (!calm.isCutout && findings.subject))) {
    see({ calm: withFindings(calm, findings), inks });
  }
}

/** What `readPhotoForWords` finds, null until it is known. */
export function usePhotoForWords(document: Document, open: boolean): { readonly reading: PhotoForWords | null; readonly sample: ScopeSourceData | null } {
  const [sample, setSample] = useState<ScopeSourceData | null>(null);
  const [reading, setReading] = useState<PhotoForWords | null>(null);
  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    void readPhotoForWords(document, controller.signal, setReading, setSample);
    return () => { controller.abort(); };
  }, [document, open]);
  return { reading, sample };
}
