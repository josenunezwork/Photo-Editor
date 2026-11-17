import type { PhotoSubjectAnalyzer } from '@/lib/library/photoMeasurementWorker';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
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
    return { faceDetected: result.face !== null, matte: result.face && result.subject ? readLocalSegmentationSelectionCandidateAlpha8(result.subject) : null };
  } catch {
    unavailable = true;
    runtime?.dispose(); runtime = null;
    return { faceDetected: null, matte: null };
  }
};
