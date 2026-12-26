import type { Document } from '@/model/Document';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

import { findSkinInRuntime, type FoundSkin, type SkinAreaSize } from './findSkinRuntime';
import type { SkinPhoto } from './skinArea';

export type { FoundSkin } from './findSkinRuntime';

let runtime: Promise<LocalSegmentationRuntime> | null = null;
const people = () => runtime ??= import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')
  .then((module) => new module.LocalSegmentationRuntime()).catch((error: unknown) => { runtime = null; throw error; });

/** Off the main thread where there are workers, so the window goes on answering. */
async function lookForSkin(photo: SkinPhoto, document: Document, signal?: AbortSignal, areaSize?: SkinAreaSize): Promise<FoundSkin | null> {
  if (signal?.aborted) return null;
  if (typeof Worker === 'undefined') return findSkinInRuntime(photo, document, people, signal, areaSize);
  const { runSmoothSkinWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
  return runSmoothSkinWorker(photo, { id: document.id, revision: document.revision }, signal ?? new AbortController().signal, areaSize);
}

let lastLook: Promise<unknown> = Promise.resolve();

/** Coverage of the skin over the whole picture, and how wide the largest face is. All looks share one model, so each waits for the one before. */
export function findSkin(photo: SkinPhoto, document: Document, signal?: AbortSignal, areaSize?: SkinAreaSize): Promise<FoundSkin | null> {
  const look = lastLook.then(() => lookForSkin(photo, document, signal, areaSize));
  lastLook = look.catch(() => null);
  return look;
}
