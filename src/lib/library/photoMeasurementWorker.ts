import { plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { measurePhoto, PHOTO_FACE_EVIDENCE_VERSION, type MeasurementPixels } from './photoMeasurements';

export type PhotoSubjectAnalyzer = (pixels: MeasurementPixels, wasmUrl?: string) => Promise<{ faceDetected: boolean | null; matte: Uint8Array | null }>;

/** `subject` asks the host worker for its local segmentation evidence on top of the plain measurements. */
export type PhotoMeasurementWorkerRequest = { kind: 'photo-measurement'; file: Blob; width: number; height: number; wasmUrl?: string; subject: boolean };
export type PhotoMeasurementWorkerResponse = { evidence: ReturnType<typeof measurePhoto> } | { error: true };

/** Runs inside the subject-cutout worker, so measurement and segmentation share one emitted worker. */
export async function measurePhotoMessage(request: PhotoMeasurementWorkerRequest, analyzeSubject?: PhotoSubjectAnalyzer): Promise<PhotoMeasurementWorkerResponse> {
  let bitmap: ImageBitmap | null = null;
  try {
    const { file, width, height } = request;
    const scale = Math.min(1, 768 / Math.max(width, height));
    bitmap = await createImageBitmap(file, { resizeWidth: Math.max(3, Math.round(width * scale)), resizeHeight: Math.max(3, Math.round(height * scale)), resizeQuality: 'high' });
    const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) throw new Error('Photo measurements are unavailable in this browser.');
    context.drawImage(bitmap, 0, 0);
    const pixels = context.getImageData(0, 0, bitmap.width, bitmap.height);
    const subjectCanvas = new OffscreenCanvas(Math.max(3, Math.round(bitmap.width / 3)), Math.max(3, Math.round(bitmap.height / 3)));
    const subjectContext = subjectCanvas.getContext('2d', { willReadFrequently: true });
    let matte: Uint8Array | undefined;
    if (subjectContext) {
      subjectContext.drawImage(bitmap, 0, 0, subjectCanvas.width, subjectCanvas.height);
      const frame = subjectContext.getImageData(0, 0, subjectCanvas.width, subjectCanvas.height);
      const working = plainBackgroundCutout({ width: frame.width, height: frame.height, data: new Uint8Array(frame.data.buffer) });
      if (working) {
        matte = new Uint8Array(bitmap.width * bitmap.height);
        for (let y = 0; y < bitmap.height; y++) for (let x = 0; x < bitmap.width; x++) {
          matte[y * bitmap.width + x] = working[Math.min(frame.height - 1, Math.floor(y * frame.height / bitmap.height)) * frame.width + Math.min(frame.width - 1, Math.floor(x * frame.width / bitmap.width))];
        }
      }
    }
    let evidence = measurePhoto(pixels, matte, 'plain-background');
    if (analyzeSubject) {
      const subject = await analyzeSubject(pixels, request.wasmUrl);
      if (subject.matte) evidence = measurePhoto(pixels, subject.matte, 'local-segmentation');
      evidence = { ...evidence, faceDetected: subject.faceDetected, faceVersion: PHOTO_FACE_EVIDENCE_VERSION };
    }
    return { evidence };
  } catch { return { error: true }; }
  finally { bitmap?.close(); }
}
