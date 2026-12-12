import type { PhotoSubjectAnalyzer } from '@/lib/library/photoMeasurementWorker';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { faceGridIsProductMarkV1, projectPhotoPeopleV1, type FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';

let runtime: LocalSegmentationRuntime | null = null;
let unavailable = false;
/** Worker-side face presence and subject matte for project photo measurements; a failure stays unavailable for this worker. */
export const analyzeProjectPhotoSubject: PhotoSubjectAnalyzer = async (frame, assetsUrl) => {
  if (unavailable) return { faceDetected: null, matte: null };
  try {
    const wasmUrl = assetsUrl ?? new URL('/litert-wasm/', self.location.origin).href;
    if (new URL(wasmUrl).origin !== self.location.origin) throw new Error('Local model assets must be on this device.');
    const environment = self as typeof self & { Module?: { locateFile?: (path: string) => string } };
    if (!runtime) environment.Module = { locateFile: path => new URL(path, wasmUrl).href };
    runtime ??= new LocalSegmentationRuntime({ wasmUrl });
    const rgba = new Uint8Array(frame.data.buffer, frame.data.byteOffset, frame.data.byteLength);
    const source = {};
    const result = await runtime.segmentSubjectAndFace({ rgba, binding: { source, document: source, documentId: 'photo-measurement',
      revision: 0, generation: 0, width: frame.width, height: frame.height, sourceDigest: await sha256Bytes(rgba) } });
    const person = result.face && result.subject ? readLocalSegmentationSelectionCandidateAlpha8(result.subject) : null;
    // Same rule as the Ask cutout (subjectCutoutLocal.ts): a weak face-skin speck on a plain-backdrop product is not a person.
    if (result.face?.portraitEvidence === false) {
      const product = plainBackgroundCutout({ width: frame.width, height: frame.height, data: rgba });
      if (product && faceGridIsProductMarkV1(result.face, frame.width, frame.height, product, person)) return { faceDetected: false, matte: null };
    }
    return { faceDetected: result.face !== null, matte: person };
  } catch {
    unavailable = true;
    runtime?.dispose(); runtime = null;
    return { faceDetected: null, matte: null };
  }
};

/** One selfie-model pass over a frame: its face grid and its body-outline (subject) matte. */
export interface ProjectPhotoPeopleModel {
  segment(frame: { readonly width: number; readonly height: number; readonly rgba: Uint8Array }): Promise<{
    readonly face: FaceConfidenceGridV1 | null; readonly person: Uint8Array | null }>;
}

/** The project run's people check (`projectPhotoPeopleV1`) on one working frame. */
export async function detectProjectPhotoPeople(
  frame: { readonly width: number; readonly height: number; readonly rgba: Uint8Array },
  model: ProjectPhotoPeopleModel,
): Promise<'detected' | 'clear'> {
  const { face, person } = await model.segment(frame);
  const product = face ? plainBackgroundCutout({ width: frame.width, height: frame.height, data: frame.rgba }) : null;
  return projectPhotoPeopleV1({ face, width: frame.width, height: frame.height, product, person });
}

/** A people model on the editor's own local segmentation runtime (page thread). */
export function localProjectPhotoPeopleModel(runtime: LocalSegmentationRuntime): ProjectPhotoPeopleModel {
  return {
    async segment(frame) {
      const source = {};
      const result = await runtime.segmentSubjectAndFace({ rgba: frame.rgba, binding: { source, document: source,
        documentId: 'project-people-check', revision: 0, generation: 0, width: frame.width, height: frame.height,
        sourceDigest: await sha256Bytes(frame.rgba) } });
      return { face: result.face, person: result.subject ? readLocalSegmentationSelectionCandidateAlpha8(result.subject) : null };
    },
  };
}
