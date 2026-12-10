import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { localMethodWorkingSource, assessSubjectMatte, countSubjectMattePieces } from '@/lib/automation/generalImage/methodLocalSubject';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import type { LibraryDocumentRef } from '@/lib/library/types';
import * as subjectCutout from '@/ui/projects/marketplace-batch-lazy/subjectCutout';
import { preparePointCutoutInReview } from './projectMethodReviewResolve';

/** Face grid whose confident cells cover the normalised box [x0, x1) × [y0, y1) of the photo. */
function faceAt(x0: number, y0: number, x1: number, y1: number, portraitEvidence: boolean | undefined): FaceConfidenceGridV1 {
  const grid = new Float32Array(256 * 256);
  for (let gy = 0; gy < 256; gy++) for (let gx = 0; gx < 256; gx++) {
    const x = (gx + 0.5) / 256, y = (gy + 0.5) / 256;
    if (x >= x0 && x < x1 && y >= y0 && y < y1) grid[gy * 256 + gx] = 1;
  }
  return { grid, portraitEvidence, preprocess: { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 256, sourceHeight: 256,
    padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 } };
}

function withPlainBackdrop(ref: LibraryDocumentRef): LibraryDocumentRef {
  const key = photoMeasurementSourceKey(ref);
  return { ...ref, photoMeasurements: { sourceKey: key, fileKey: key, evidence: {
    version: 1, width: ref.width, height: ref.height, sharpness: 1, sharpnessRegion: 'subject', noise: 1, hash: '0123456789abcdef',
    exposure: { mean: 0.5, median: 0.5, highlightsClipped: 0, shadowsClipped: 0 },
    colourCast: { red: 0, green: 0, blue: 0, strength: 0 },
    subject: { area: 0.3, x: 0.5, y: 0.5, method: 'plain-background' },
  } } } as LibraryDocumentRef;
}

type Case = {
  readonly refusalReason: string;
  readonly plain: boolean;
  readonly face: 'weak-on-cut' | 'weak-off-cut' | 'portrait' | 'unknown' | null;
  readonly badMatte?: boolean;
};

/** Holds photo 0 with `refusalReason`, then clicks it with a cut that reports the given face. */
async function clickHeld({ refusalReason, plain, face, badMatte }: Case) {
  const s = await methodJobTestSetup();
  const source = s.sources[0]!;
  const pixelDigest = await sha256Bytes(source.rgba);
  s.publication.readSource.mockResolvedValueOnce({ ...source, evidence: {
    width: source.width, height: source.height, pixelDigest, refusalReason,
  } });
  await s.coordinator.runNext();
  const initial = (await s.database.listItems('method-job')).items[0]!;
  expect(initial).toMatchObject({ status: 'skipped', needsCheck: true });
  if (plain) s.project.documents[0] = withPlainBackdrop(s.project.documents[0]!);

  const working = localMethodWorkingSource(source);
  const alpha = badMatte
    ? new Uint8Array(working.width * working.height).fill(255)
    : Uint8Array.from({ length: working.width * working.height }, (_, i) => working.data[i * 4 + 3]!);
  // The product's bounding box in normalised coordinates, so a weak face can sit on it or off it.
  let minX = 1, minY = 1, maxX = 0, maxY = 0;
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i]! < 128) continue;
    const x = (i % working.width + 0.5) / working.width, y = (Math.floor(i / working.width) + 0.5) / working.height;
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y);
  }
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, r = Math.min(maxX - minX, maxY - minY) / 6;
  const onCut = (evidence: boolean | undefined) => faceAt(cx - r, cy - r, cx + r, cy + r, evidence);
  const grid = face === 'weak-on-cut' ? onCut(false)
    : face === 'portrait' ? onCut(true)
      : face === 'unknown' ? onCut(undefined)
        : face === 'weak-off-cut' ? faceAt(0, 0, Math.max(0.02, minX - 0.02), 0.05, false)
          : null;

  const compute = vi.spyOn(subjectCutout, 'computeSubjectCutout').mockImplementation(async (_pixels, _signal, _onInference, options) => {
    options?.onFaceGrid?.(grid);
    return { method: 'contrast', alpha, ...(grid ? { faceGrid: grid } : {}) };
  });
  try {
    const signal = new AbortController().signal;
    const review = await preparePointCutoutInReview({
      database: s.database, jobId: 'method-job', project: s.project, readSource: s.publication.readSource,
      ordinal: 0, documentRefId: source.identity, signal,
    });
    expect(review).not.toBeNull();
    const promoted = await review!.retry({ x: cx, y: cy }, signal);
    expect(compute).toHaveBeenCalledTimes(1);
    const after = (await s.database.listItems('method-job')).items[0]!;
    return { promoted, initial, after, candidate: await s.database.readMethodCandidate('method-job', 0), s, alpha, working };
  } finally {
    compute.mockRestore();
  }
}

describe('point cutout on a person-or-pet hold', () => {
  it('releases a weak face on the clicked product when the run flagged a person on a plain backdrop', async () => {
    const { promoted, candidate, s } = await clickHeld({ refusalReason: 'person-or-animal', plain: true, face: 'weak-on-cut' });
    expect(promoted).toBe(true);
    expect(candidate?.receipt.subject?.route).toBe('product-click');
    expect(candidate?.receipt.failures).toEqual([]);
    expect(s.commands()).toBe(0);
  });

  it.each([
    ['real person evidence (portrait context)', { refusalReason: 'person-or-animal', plain: true, face: 'portrait' }],
    ['a face with no portrait reading', { refusalReason: 'person-or-animal', plain: true, face: 'unknown' }],
    ['a weak face off the clicked product', { refusalReason: 'person-or-animal', plain: true, face: 'weak-off-cut' }],
    ['a photo with no plain backdrop measurement', { refusalReason: 'person-or-animal', plain: false, face: 'weak-on-cut' }],
    ['a non-person hold', { refusalReason: 'not-separated; local-object-model-unavailable', plain: true, face: 'weak-on-cut' }],
  ] as const)('keeps refusing a face in the click cut for %s', async (_name, input) => {
    const { promoted, initial, after, candidate } = await clickHeld(input);
    expect(promoted).toBe(false);
    expect(after).toEqual(initial);
    expect(candidate).toBeFalsy();
  });

  it('keeps the matte checks after the face is accepted', async () => {
    const { promoted, initial, after, alpha, working } = await clickHeld({
      refusalReason: 'person-or-animal', plain: true, face: 'weak-on-cut', badMatte: true,
    });
    expect(assessSubjectMatte(working, alpha, { pieces: countSubjectMattePieces(alpha, working.width, working.height) }).reason)
      .toBeTruthy();
    expect(promoted).toBe(false);
    expect(after).toEqual(initial);
  });

  it('still releases a person-flag hold whose click cut finds no face', async () => {
    const { promoted } = await clickHeld({ refusalReason: 'person-or-animal', plain: false, face: null });
    expect(promoted).toBe(true);
  });
});
