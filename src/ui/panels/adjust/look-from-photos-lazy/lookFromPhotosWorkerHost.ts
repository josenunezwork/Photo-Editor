import type { LookSampleProfile } from '@/lib/effect/lookFromPhotos/lookSampleTypes';
import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { getPlatformHost } from '@/lib/platform/host/platformHost';

import LookFromPhotosWorker from './lookFromPhotos.worker?worker';
import type { LookSampleReading } from './lookFromPhotos.worker';

export interface SampleFile {
  readonly id: string;
  readonly name: string;
  readonly file: File;
}

export interface SampleMeasureOutcome {
  readonly id: string;
  readonly name: string;
  /** Null when the photo cannot be read. */
  readonly profile: LookSampleProfile | null;
  readonly thumbBlob: Blob | null;
}

/** One photo to a worker of its own, which ends with the answer or when stopped, and gives the photo's pixels back with it. */
function readInWorker(photo: File, signal: AbortSignal): Promise<LookSampleReading | null> {
  return new Promise((resolve) => {
    const worker = new LookFromPhotosWorker();
    const settle = (reading: LookSampleReading | null) => {
      signal.removeEventListener('abort', giveUp);
      worker.terminate();
      resolve(reading);
    };
    const giveUp = () => settle(null);
    signal.addEventListener('abort', giveUp, { once: true });
    worker.onerror = giveUp;
    worker.onmessageerror = giveUp;
    worker.onmessage = (event: MessageEvent<LookSampleReading | null>) => settle(event.data);
    worker.postMessage(photo);
  });
}

/** Phone photos and camera RAW become a picture the browser can open first. */
async function readSample(file: File, signal: AbortSignal): Promise<LookSampleReading | null> {
  try {
    const photo = await toBrowserDecodableImageFile(file, { systemImage: getPlatformHost().image });
    return signal.aborted ? null : await readInWorker(photo, signal);
  } catch {
    return null;
  }
}

/** Reads the samples one after the other, so that never more than one is held at full size. Null when stopped. */
export async function measureSampleFilesInWorker(
  items: readonly SampleFile[],
  signal: AbortSignal,
  onProgress?: (completed: number, total: number) => void,
): Promise<readonly SampleMeasureOutcome[] | null> {
  const outcomes: SampleMeasureOutcome[] = [];
  for (const { id, name, file } of items) {
    if (signal.aborted) return null;
    const reading = await readSample(file, signal);
    outcomes.push({ id, name, profile: reading?.profile ?? null, thumbBlob: reading?.thumb ?? null });
    onProgress?.(outcomes.length, items.length);
  }
  return signal.aborted ? null : outcomes;
}
