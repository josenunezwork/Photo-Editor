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

type CutoutWorkerClientModule = typeof import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');

export interface PhotoFindingsOptions {
  /** Optional already-preloaded worker client module. */
  readonly clientModule?: Promise<CutoutWorkerClientModule | null>;
  /** When the subject worker is unavailable/returns null, still check the face finder so face framing works. */
  readonly fallbackFacesWhenNoCutout?: boolean;
  /** Include a face bounding box derived from `faceMask` in `faces` when the tiled face finder was skipped. */
  readonly includeFaceMaskBox?: boolean;
}

function boxFromAlpha(alpha: Uint8Array, width: number, height: number, frame: { readonly width: number; readonly height: number }): PhotoBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (alpha[row + x]! < 128) continue;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  if (x1 < x0 || y1 < y0) return null;
  const sx = frame.width / width, sy = frame.height / height;
  return { x: x0 * sx, y: y0 * sy, w: (x1 - x0 + 1) * sx, h: (y1 - y0 + 1) * sy };
}

/**
 * Shared on-device subject, person and face finder for Words on Photo and Same in Another Size.
 * Runs the tiled face finder only when person evidence is present without a close-up face grid (or when cutout is absent).
 */
export async function findPhotoSubjectAndFaces(
  sample: { readonly data: ArrayLike<number>; readonly height: number; readonly width: number },
  frame: { readonly width: number; readonly height: number },
  documentId: string,
  signal: AbortSignal,
  options?: PhotoFindingsOptions,
): Promise<PhotoFindings> {
  if (signal.aborted || typeof Worker === 'undefined') return {};
  const client = options?.clientModule ? await options.clientModule : await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  if (signal.aborted || !client) return {};
  const { width, height } = sample;
  const rgba = sample.data instanceof Uint8Array ? sample.data : Uint8Array.from(sample.data);
  const seen: { faceGrid: FaceConfidenceGridV1 | null; personMatte: Uint8Array | null } = { faceGrid: null, personMatte: null };
  const cutout = typeof client.runSubjectCutoutWorker === 'function'
    ? await Promise.resolve().then(() => client.runSubjectCutoutWorker(
      { width, height, rgba, documentId },
      signal,
      (fg) => { seen.faceGrid = fg; },
      undefined,
      undefined,
      (pm) => { seen.personMatte = pm; },
    )).catch(() => null)
    : null;
  if (signal.aborted) return {};
  const { faceGrid, personMatte } = seen;
  const isProductMark = Boolean(
    faceGrid && faceGrid.portraitEvidence === false && cutout !== null
    && faceMatteCoverageV1(faceGrid, width, height, personMatte) <= PRODUCT_MARK_FACE_MATTE_MAX_V1
    && faceGridIsProductMarkV1(faceGrid, width, height, cutout.alpha, personMatte),
  );
  const faceAlpha = faceGrid && !isProductMark ? upsampleFaceConfidenceGridAlpha8V1(faceGrid, width, height) : null;
  const faces: PhotoBox[] = [];
  const shouldRunTiledFaceFinder = !faceAlpha && (
    personMatteShareV1(personMatte) >= DISTANT_PERSON_MATTE_MIN
    || (Boolean(options?.fallbackFacesWhenNoCutout) && !cutout)
  );
  if (shouldRunTiledFaceFinder && typeof client.runFindPrivateFacesWorker === 'function') {
    const found = await Promise.resolve()
      .then(() => client.runFindPrivateFacesWorker({ width, height, rgba }, frame.width, frame.height, signal))
      .catch(() => []);
    for (const candidate of found) {
      faces.push({ x: candidate.rect.x, y: candidate.rect.y, w: candidate.rect.w, h: candidate.rect.h });
    }
  } else if (faceAlpha && options?.includeFaceMaskBox) {
    const box = boxFromAlpha(faceAlpha, width, height, frame);
    if (box) faces.push(box);
  }
  return {
    subject: cutout ? { width, height, alpha: cutout.alpha } : null,
    person: personMatte && personMatteShareV1(personMatte) > 0 ? { width, height, alpha: personMatte } : null,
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
  const findings = await findPhotoSubjectAndFaces(photo, document, document.id, signal).catch(() => null);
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
