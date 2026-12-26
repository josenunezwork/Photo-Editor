import {
  resolvePersonEvidence,
  type PersonClassBox,
  type PersonClassEvidence,
  type PersonClassSample,
} from '@/lib/automation/agent/creativePartner/regions/personRecolorParts';
import { askPreparationWorkerClient } from './askPreparationWorkerClient';

/** Padded bounding box around non-zero coverage in `alpha8` so small/distant people get a zoomed class pass. */
export function focusBoxFromAlpha8(alpha8: Uint8Array, width: number, height: number): PersonClassBox | null {
  if (alpha8.length !== width * height || width < 1 || height < 1) return null;
  let minX = width, minY = height, maxX = -1, maxY = -1;
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 260_000)));
  for (let y = 0; y < height; y += step) {
    const row = y * width;
    for (let x = 0; x < width; x += step) {
      if (alpha8[row + x]! < 64) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < minX || maxY < minY) return null;
  const bw = maxX - minX + 1, bh = maxY - minY + 1;
  const padX = Math.max(bw * 0.45, width * 0.08);
  const padY = Math.max(bh * 0.65, height * 0.12);
  const x = Math.max(0, Math.floor(minX - padX));
  const y = Math.max(0, Math.floor(minY - padY));
  const right = Math.min(width, Math.ceil(maxX + 1 + padX));
  const bottom = Math.min(height, Math.ceil(maxY + 1 + padY));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** Runs the bundled 6-class people model off the main thread; returns `null` if unavailable (e.g. headless tests). */
export async function resolvePersonEvidenceForSample(
  sample: PersonClassSample,
  signal: AbortSignal,
  focusBox?: PersonClassBox | null,
): Promise<PersonClassEvidence | null> {
  if (signal.aborted || typeof Worker === 'undefined') return null;
  try {
    const { runPeopleClassesWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    if (signal.aborted) return null;
    return await resolvePersonEvidence(sample, runPeopleClassesWorker, signal, focusBox);
  } catch {
    return null;
  }
}

/** Builds a softly feathered, skin-safe hair mask off the main thread for hair wishes ("make her hair darker"). */
export async function resolvePersonHairRegion(
  sample: Readonly<{ width: number; height: number; data: Uint8Array }>,
  signal: AbortSignal,
  focusBox?: PersonClassBox | null,
): Promise<{
  readonly alpha8: Uint8Array;
  readonly precomputed: Readonly<{ digest: string; flippedFloatMask: Float32Array; ownedAlpha8: boolean }>;
} | null> {
  const evidence = await resolvePersonEvidenceForSample(sample, signal, focusBox);
  if (signal.aborted || !evidence?.hasPerson) return null;
  const prepared = await askPreparationWorkerClient.preparePersonHairMask(sample, evidence, signal);
  if (signal.aborted || !prepared) return null;
  return {
    alpha8: prepared.alpha8,
    precomputed: { digest: prepared.digest, flippedFloatMask: prepared.flippedFloatMask, ownedAlpha8: true },
  };
}

/** Captures full-size composite pixels from `renderer` without altering selection state. */
export async function capturePersonSample(
  renderer: Readonly<{
    captureCompositeSample(doc: unknown, maxEdge: number): Readonly<{ width: number; height: number; data: Uint8Array }> | null;
    captureCompositeSampleAsync?(doc: unknown, maxEdge: number, signal?: AbortSignal): Promise<Readonly<{ width: number; height: number; data: Uint8Array }> | null>;
  }>,
  sourceDocument: unknown,
  width: number,
  height: number,
  signal: AbortSignal,
): Promise<Readonly<{ width: number; height: number; data: Uint8Array }> | null> {
  const maxEdge = Math.max(width, height);
  const sample = typeof renderer.captureCompositeSampleAsync === 'function'
    ? await renderer.captureCompositeSampleAsync(sourceDocument, maxEdge, signal)
    : renderer.captureCompositeSample(sourceDocument, maxEdge);
  return sample?.width === width && sample.height === height ? sample : null;
}
