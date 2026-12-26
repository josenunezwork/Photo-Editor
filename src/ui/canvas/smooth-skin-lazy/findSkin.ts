import type { Document } from '@/model/Document';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

import { findSkinInRuntime, type FoundSkin, type SkinAreaSize } from './findSkinRuntime';
import type { SkinPhoto } from './skinArea';

export type { FoundSkin, SkinAreaSize, SkinDocumentRef } from './findSkinRuntime';
export { findSkinInRuntime } from './findSkinRuntime';

let runtime: Promise<LocalSegmentationRuntime> | null = null;
const people = () => runtime ??= import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')
  .then((module) => new module.LocalSegmentationRuntime()).catch((error: unknown) => { runtime = null; throw error; });

/** Coverage of the skin over the whole picture, and how wide the largest face is. Runs off the main thread when Workers exist. */
export async function findSkin(
  photo: SkinPhoto,
  document: Document,
  signal?: AbortSignal,
  areaSize?: SkinAreaSize,
): Promise<FoundSkin | null> {
  if (typeof Worker !== 'undefined') {
    const { runSmoothSkinWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    return runSmoothSkinWorker(photo, { id: document.id, revision: document.revision }, signal ?? new AbortController().signal, areaSize);
  }
  return findSkinInRuntime(photo, document, people, signal, areaSize);
}
