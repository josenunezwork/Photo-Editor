import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { deriveFaceConfidenceGridFromLogitsV1, faceGridIsProductMarkV1, upsampleFaceConfidenceGridAlpha8V1, type FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { localMethodWorkingSource, assessSubjectMatte, countSubjectMattePieces } from '@/lib/automation/generalImage/methodLocalSubject';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import { photoMeasurementSourceKey } from '@/lib/library/photoMeasurementCache';
import type { LibraryDocumentRef } from '@/lib/library/types';
import * as subjectCutout from '@/ui/projects/marketplace-batch-lazy/subjectCutout';
import { clickedFaceIsProductPrint, preparePointCutoutInReview } from './projectMethodReviewResolve';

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
  /** Overrides `face` with any grid built on the clicked product's frame. */
  readonly faceGrid?: (at: ProductFrame) => FaceConfidenceGridV1;
  /** The selfie model's subject matte the cut reports; omitted means the cut never reports one. */
  readonly personMatte?: (at: ProductFrame, face: FaceConfidenceGridV1 | null) => Uint8Array | null;
  /** Replaces the clicked cut-out (the product's own outline by default). */
  readonly cut?: (at: ProductFrame) => Uint8Array;
};

/** The clicked product in working pixels, with its bounding box in normalised coordinates. */
type ProductFrame = {
  readonly W: number; readonly H: number; readonly alpha: Uint8Array;
  readonly minX: number; readonly minY: number; readonly maxX: number; readonly maxY: number;
};

/** Holds photo 0 with `refusalReason`, then clicks it with a cut that reports the given face. */
async function clickHeld({ refusalReason, plain, face, badMatte, faceGrid, personMatte, cut }: Case) {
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
  let alpha: Uint8Array = badMatte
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
  let frame: ProductFrame = { W: working.width, H: working.height, alpha, minX, minY, maxX, maxY };
  if (cut) {
    alpha = cut(frame);
    frame = { ...frame, alpha };
  }
  const grid = faceGrid ? faceGrid(frame) : face === 'weak-on-cut' ? onCut(false)
    : face === 'portrait' ? onCut(true)
      : face === 'unknown' ? onCut(undefined)
        : face === 'weak-off-cut' ? faceAt(0, 0, Math.max(0.02, minX - 0.02), 0.05, false)
          : null;

  const matte = personMatte?.(frame, grid);
  let matteAsked = false;
  const compute = vi.spyOn(subjectCutout, 'computeSubjectCutout').mockImplementation(async (_pixels, _signal, _onInference, options) => {
    options?.onFaceGrid?.(grid);
    matteAsked = Boolean(options?.onPersonMatte);
    if (matte !== undefined) options?.onPersonMatte?.(matte);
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
    return { promoted, initial, after, candidate: await s.database.readMethodCandidate('method-job', 0), s, alpha, working, matteAsked };
  } finally {
    compute.mockRestore();
  }
}

describe('point cutout on a person-or-pet hold', () => {
  it.each([
    // A weak face (no portrait evidence) on the clicked cut-out is not proof of a product: a full-length person's face
    // is weak and lies wholly on their own cut-out. Without the selfie person matte this path cannot tell them apart.
    ['a weak face on the clicked cut-out', { refusalReason: 'person-or-animal', plain: true, face: 'weak-on-cut' }],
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

  it('refuses a person-flag hold whose no-face click cut fails the matte checks', async () => {
    const { promoted, initial, after, alpha, working } = await clickHeld({
      refusalReason: 'person-or-animal', plain: true, face: null, badMatte: true,
    });
    expect(assessSubjectMatte(working, alpha, { pieces: countSubjectMattePieces(alpha, working.width, working.height) }).reason)
      .toBeTruthy();
    expect(promoted).toBe(false);
    expect(after).toEqual(initial);
  });

  it('does not release a full-length real person (small weak face, hair above, clothes below) clicked on a plain backdrop', async () => {
    const s = await methodJobTestSetup();
    const source = s.sources[0]!;
    const pixelDigest = await sha256Bytes(source.rgba);
    s.publication.readSource.mockResolvedValueOnce({ ...source, evidence: {
      width: source.width, height: source.height, pixelDigest, refusalReason: 'person-or-animal' } });
    await s.coordinator.runNext();
    const initial = (await s.database.listItems('method-job')).items[0]!;
    s.project.documents[0] = withPlainBackdrop(s.project.documents[0]!);

    // The standing person IS the cut-out: the selfie model's own subject matte, as the portrait route returns it.
    const working = localMethodWorkingSource(source);
    const W = working.width, H = working.height;
    const body = Uint8Array.from({ length: W * H }, (_, i) => working.data[i * 4 + 3]!);
    let minX = W, minY = H, maxX = 0, maxY = 0;
    for (let i = 0; i < body.length; i++) if (body[i]! >= 128) {
      minX = Math.min(minX, i % W); maxX = Math.max(maxX, i % W); minY = Math.min(minY, Math.floor(i / W)); maxY = Math.max(maxY, Math.floor(i / W));
    }
    // Model logits of that person: hair, then a face of ~0.6% of the frame (a full-length shot), then clothes.
    const g = (v: number, n: number) => Math.floor(v / n * 256);
    const gx0 = g(minX, W), gx1 = g(maxX + 1, W), gy0 = g(minY, H);
    const fcx = (gx0 + gx1) / 2, faceTop = gy0 + 12, faceW = 18, faceH = 22;
    const logits = new Float32Array(256 * 256 * 6);
    for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
      const on = body[Math.min(H - 1, Math.floor((y + .5) / 256 * H)) * W + Math.min(W - 1, Math.floor((x + .5) / 256 * W))]! >= 128;
      let c = 0;
      if (on) {
        const inFaceCols = Math.abs(x - fcx) <= faceW / 2;
        c = y < faceTop ? 1 : y < faceTop + faceH && inFaceCols ? 3 : y < faceTop + faceH ? 1 : 4;
      }
      logits[(y * 256 + x) * 6 + c] = 9;
    }
    const face = deriveFaceConfidenceGridFromLogitsV1(logits, { kind: 'rgba8-aspect-fit-letterbox-256-v1', sourceWidth: 256, sourceHeight: 256,
      padLeft: 0, padTop: 0, resizedWidth: 256, resizedHeight: 256 });
    // A full-length face is under 1% of the frame, so the detector reads it as weak (no portrait evidence) ...
    expect(face?.portraitEvidence).toBe(false);
    // ... and the cutout worker keeps it (the model calls the object a person), so it does reach the click path.
    expect(faceGridIsProductMarkV1(face!, W, H, body, body)).toBe(false);

    // The selfie model's own matte is reported too: the person it found is that same body.
    let matteAsked = false;
    const compute = vi.spyOn(subjectCutout, 'computeSubjectCutout').mockImplementation(async (_p, _s, _i, options) => {
      options?.onFaceGrid?.(face);
      matteAsked = Boolean(options?.onPersonMatte);
      options?.onPersonMatte?.(body.slice());
      return { method: 'portrait', alpha: body, faceGrid: face! };
    });
    try {
      const signal = new AbortController().signal;
      const review = await preparePointCutoutInReview({ database: s.database, jobId: 'method-job', project: s.project,
        readSource: s.publication.readSource, ordinal: 0, documentRefId: source.identity, signal });
      const promoted = await review!.retry({ x: (minX + maxX + 1) / 2 / W, y: (minY + maxY + 1) / 2 / H }, signal);
      expect(matteAsked).toBe(true);
      expect(promoted).toBe(false);
      expect((await s.database.listItems('method-job')).items[0]!).toEqual(initial);
    } finally { compute.mockRestore(); }
  });

  it('still releases a person-flag hold whose click cut finds no face', async () => {
    const { promoted } = await clickHeld({ refusalReason: 'person-or-animal', plain: false, face: null });
    expect(promoted).toBe(true);
  });
});

/** Fills the normalised box [x0, x1) × [y0, y1) of a W × H mask. */
function fill(mask: Uint8Array, W: number, H: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const nx = (x + 0.5) / W, ny = (y + 0.5) / H;
    if (nx >= x0 && nx < x1 && ny >= y0 && ny < y1) mask[y * W + x] = 255;
  }
  return mask;
}
/** The face grid's own pixels at working size, as the selfie model marks face skin as subject. */
const faceSkin = ({ W, H }: ProductFrame, face: FaceConfidenceGridV1 | null) =>
  Uint8Array.from(upsampleFaceConfidenceGridAlpha8V1(face!, W, H)!, v => (v >= 128 ? 255 : 0));
/** A weak face of side 1/3 of the product's smaller side, centred on it: a portrait printed on a box. */
const printedFaceWith = ({ minX, minY, maxX, maxY }: ProductFrame, portraitEvidence: boolean | undefined) => {
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2, r = Math.min(maxX - minX, maxY - minY) / 6;
  return faceAt(cx - r, cy - r, cx + r, cy + r, portraitEvidence);
};
const printedFace = (at: ProductFrame) => printedFaceWith(at, false);
const PERSON_HOLD = { refusalReason: 'person-or-animal', plain: true, face: null } as const;

describe('a clicked product that carries a printed face', () => {
  it('is released when the selfie model calls the clicked object background apart from the printed face', async () => {
    const { promoted, after, candidate, matteAsked } = await clickHeld({ ...PERSON_HOLD, faceGrid: printedFace, personMatte: faceSkin });
    expect(matteAsked).toBe(true);
    expect(promoted).toBe(true);
    expect(after).toMatchObject({ status: 'succeeded' });
    expect(candidate).toBeTruthy();
  });

  it.each([
    ['no matte is reported', { personMatte: undefined }],
    ['the model reports no matte', { personMatte: () => null }],
    ['the matte is a different size', { personMatte: (at: ProductFrame, f: FaceConfidenceGridV1 | null) => faceSkin(at, f).subarray(1) }],
    ['the face has portrait evidence', { faceGrid: (at: ProductFrame) => printedFaceWith(at, true) }],
    ['the face has no portrait reading', { faceGrid: (at: ProductFrame) => printedFaceWith(at, undefined) }],
  ] as const)('stays held when %s', async (_name, change) => {
    const { promoted, initial, after, candidate } = await clickHeld({ ...PERSON_HOLD, faceGrid: printedFace, personMatte: faceSkin, ...change });
    expect(promoted).toBe(false);
    expect(after).toEqual(initial);
    expect(candidate).toBeFalsy();
  });

  it.each([
    ['a non-person hold', { refusalReason: 'not-separated; local-object-model-unavailable' }],
    ['a photo with no stored plain backdrop', { plain: false }],
  ] as const)('stays held, without asking for the matte, on %s', async (_name, change) => {
    const { promoted, initial, after, matteAsked } = await clickHeld({ ...PERSON_HOLD, faceGrid: printedFace, personMatte: faceSkin, ...change });
    expect(matteAsked).toBe(false);
    expect(promoted).toBe(false);
    expect(after).toEqual(initial);
  });
});

describe('a real person in a clicked cut never leaves the hold', () => {
  it.each([
    // The person IS the clicked cut-out: the selfie model calls all of it person.
    ['the person who is the clicked cut-out', {
      faceGrid: printedFace, personMatte: (at: ProductFrame) => at.alpha.slice(),
    }],
    // A child: a large weak face high on a small body the model calls person.
    ['a child', {
      faceGrid: ({ minX, minY, maxX, maxY }: ProductFrame) => {
        const w = maxX - minX;
        return faceAt(minX + w * 0.3, minY + (maxY - minY) * 0.05, maxX - w * 0.3, minY + (maxY - minY) * 0.3, false);
      },
      personMatte: (at: ProductFrame) => at.alpha.slice(),
    }],
    // A head cropped by the top of the frame, peeking over the clicked box: the model's head runs off the box.
    ['a cropped head over the clicked product', {
      faceGrid: ({ minX, minY, maxX, maxY }: ProductFrame) => {
        const cx = (minX + maxX) / 2, r = Math.min(maxX - minX, maxY - minY) / 8;
        return faceAt(cx - r, minY + 0.01, cx + r, minY + 0.01 + 2 * r, false);
      },
      personMatte: (at: ProductFrame, f: FaceConfidenceGridV1 | null) => {
        const cx = (at.minX + at.maxX) / 2, r = Math.min(at.maxX - at.minX, at.maxY - at.minY) / 8;
        return fill(faceSkin(at, f), at.W, at.H, cx - r, 0, cx + r, at.minY + 0.02);
      },
    }],
    // The same head whose hair and shoulders the model finds inside the box outline: far more person than a face.
    ['a cropped head and shoulders inside the clicked outline', {
      faceGrid: ({ minX, minY, maxX, maxY }: ProductFrame) => {
        const cx = (minX + maxX) / 2, r = Math.min(maxX - minX, maxY - minY) / 10;
        return faceAt(cx - r, minY + 0.01, cx + r, minY + 0.01 + 2 * r, false);
      },
      personMatte: (at: ProductFrame, f: FaceConfidenceGridV1 | null) => {
        const cx = (at.minX + at.maxX) / 2, r = Math.min(at.maxX - at.minX, at.maxY - at.minY) / 10;
        return fill(faceSkin(at, f), at.W, at.H, cx - 2.5 * r, at.minY + 0.01, cx + 2.5 * r, at.minY + 0.01 + 3.2 * r);
      },
    }],
    // A small real face (under 1% of the frame) over the product, its body continuing off the clicked outline.
    ['a small real face whose body runs off the clicked product', {
      faceGrid: ({ maxX, minY, maxY }: ProductFrame) => {
        const cy = (minY + maxY) / 2;
        return faceAt(maxX - 0.07, cy - 0.04, maxX - 0.01, cy + 0.04, false);
      },
      personMatte: (at: ProductFrame, f: FaceConfidenceGridV1 | null) => {
        const cy = (at.minY + at.maxY) / 2;
        return fill(faceSkin(at, f), at.W, at.H, at.maxX - 0.07, cy + 0.03, Math.min(1, at.maxX + 0.2), Math.min(1, cy + 0.4));
      },
    }],
    // A cropped head that IS the clicked cut-out: the face fills most of it, and the model calls all of it person.
    ['a cropped head that is the clicked cut-out', {
      faceGrid: ({ minX, minY, maxX, maxY }: ProductFrame) => {
        const w = maxX - minX, h = maxY - minY;
        return faceAt(minX + w * 0.2, minY + h * 0.2, maxX - w * 0.2, maxY - h * 0.2, false);
      },
      personMatte: (at: ProductFrame) => at.alpha.slice(),
    }],
    // A head lying on the clicked box whose neck leaves its outline (the body is out of frame or behind it).
    ['a head on the clicked product whose neck leaves the outline', {
      faceGrid: ({ maxX, minY, maxY }: ProductFrame) => {
        const cy = (minY + maxY) / 2;
        return faceAt(maxX - 0.09, cy - 0.04, maxX - 0.01, cy + 0.04, false);
      },
      personMatte: (at: ProductFrame, f: FaceConfidenceGridV1 | null) => {
        const cy = (at.minY + at.maxY) / 2;
        return fill(faceSkin(at, f), at.W, at.H, at.maxX - 0.03, cy - 0.015, Math.min(1, at.maxX + 0.06), cy + 0.015);
      },
    }],
    // A real face beside the product, off the clicked cut-out.
    ['a real face off the clicked product', {
      faceGrid: ({ minX }: ProductFrame) => faceAt(0, 0, Math.max(0.02, minX - 0.02), 0.05, false),
      personMatte: faceSkin,
    }],
  ] as const)('refuses %s', async (_name, change) => {
    const { promoted, initial, after, candidate, matteAsked, alpha, working } = await clickHeld({ ...PERSON_HOLD, ...change });
    expect(matteAsked).toBe(true);
    // The cut itself would pass the matte checks: only the face rule holds it.
    expect(assessSubjectMatte(working, alpha, { pieces: countSubjectMattePieces(alpha, working.width, working.height) }).reason).toBeFalsy();
    expect(promoted).toBe(false);
    expect(after).toEqual(initial);
    expect(candidate).toBeFalsy();
  });
});

// Fix round 1 (review finding 1): the person-model region joined to the face was the only part weighed, so a real
// person whose torso a large product hides (face + short hair + neck inside the clicked silhouette, legs a separate
// matte component) was released. Every person-matte pixel now counts, wherever it lies.
describe('a real person carrying or standing behind a large product never leaves the hold', () => {
  const W = 256, H = 256;
  // A full-length model holds a big carton in front of the torso: a small weak face, short hair above, a neck down to
  // the carton's top edge; the carton hides torso and arms; legs show below it.
  const face = faceAt(0.465, 0.10, 0.535, 0.17, false);
  const head = () => {
    const m = Uint8Array.from(upsampleFaceConfidenceGridAlpha8V1(face, W, H)!, v => (v >= 128 ? 255 : 0));
    fill(m, W, H, 0.455, 0.07, 0.545, 0.10); // short hair
    fill(m, W, H, 0.48, 0.17, 0.52, 0.20); // neck
    return m;
  };
  const faceOnly = () => Uint8Array.from(upsampleFaceConfidenceGridAlpha8V1(face, W, H)!, v => (v >= 128 ? 255 : 0));
  const carton = () => fill(new Uint8Array(W * H), W, H, 0.25, 0.20, 0.75, 0.70);
  const legs = (m: Uint8Array) => fill(m, W, H, 0.42, 0.70, 0.58, 0.98);
  const withHead = (clicked: Uint8Array) => {
    const h = head();
    for (let i = 0; i < clicked.length; i++) if (h[i]) clicked[i] = 255;
    return clicked;
  };

  it.each([
    ['the click cut is the carton with the head joined to it (legs cut away)', () => withHead(carton()), () => legs(head())],
    ['the click cut is the whole silhouette: head, carton and legs', () => withHead(legs(carton())), () => legs(head())],
    ['a bare head (face, short hair, neck) rests inside a large clicked outline',
      () => fill(new Uint8Array(W * H), W, H, 0.2, 0.03, 0.8, 0.9), head],
    ['a bald head whose only other person pixels are a short neck',
      () => fill(new Uint8Array(W * H), W, H, 0.2, 0.03, 0.8, 0.9), () => fill(faceOnly(), W, H, 0.485, 0.17, 0.515, 0.19)],
    ['the face alone joins the product but the legs show below it',
      () => fill(new Uint8Array(W * H), W, H, 0.2, 0.03, 0.8, 0.9), () => legs(faceOnly())],
    ['the face alone joins the product but a hand shows at its edge, off the face',
      () => fill(new Uint8Array(W * H), W, H, 0.2, 0.03, 0.8, 0.9), () => fill(faceOnly(), W, H, 0.20, 0.40, 0.24, 0.44)],
  ] as const)('refuses when %s', (_name, clicked, personMatte) => {
    // The share rule alone would pass: the product is most of the clicked object.
    expect(faceGridIsProductMarkV1(face, W, H, clicked(), personMatte())).toBe(true);
    expect(clickedFaceIsProductPrint(face, W, H, clicked(), personMatte())).toBe(false);
  });

  it('still releases a printed face the model calls face skin and nothing else, on a large product', () => {
    const clicked = fill(new Uint8Array(W * H), W, H, 0.2, 0.03, 0.8, 0.9);
    expect(clickedFaceIsProductPrint(face, W, H, clicked, faceOnly())).toBe(true);
  });
});

// Fix round 2 (review-1 opus finding): weighing every person pixel in the frame refused the lane's own gain case, a
// printed-face box touching a second object the selfie model calls person (a doll or mannequin beside it). When the
// model calls the face itself background, a person-called object elsewhere is a different object; it is released only
// while nothing person-called lies on the clicked cut-out or close around the face.
describe('a printed face beside another object the selfie model calls person', () => {
  const W = 240, H = 240;
  const at = (x0: number, y0: number, x1: number, y1: number) => fill(new Uint8Array(W * H), W, H, x0 / W, y0 / H, x1 / W, y1 / H);
  const face = faceAt(70 / W, 95 / H, 90 / W, 115 / H, false);
  const box = () => at(50, 80, 110, 170);
  const doll = () => at(110, 50, 190, 190);

  it('is released when the model calls the doll person and the printed face background (reviewer repro)', () => {
    expect(faceGridIsProductMarkV1(face, W, H, box(), doll())).toBe(true);
    expect(clickedFaceIsProductPrint(face, W, H, box(), doll())).toBe(true);
  });

  it.each([
    ['the model also calls the face person', () => { const m = doll(); return fill(m, W, H, 70 / W, 95 / H, 90 / W, 115 / H); }],
    ['hair just above the face, off a clicked box whose top is near the face', () => { const m = doll(); return fill(m, W, H, 68 / W, 85 / H, 92 / W, 92 / H); }],
    ['a neck just below the face, on the clicked box', () => { const m = doll(); return fill(m, W, H, 76 / W, 115 / H, 84 / W, 125 / H); }],
    ['a hand on the clicked box away from the face', () => { const m = doll(); return fill(m, W, H, 95 / W, 150 / H, 105 / W, 160 / H); }],
    ['the doll is part of the clicked cut-out', () => doll()],
  ] as const)('stays held when %s', (name, personMatte) => {
    const clicked = name === 'the doll is part of the clicked cut-out' ? fill(box(), W, H, 110 / W, 50 / H, 120 / W, 190 / H)
      : name.startsWith('hair') ? at(50, 92, 110, 170) : box();
    // The share rule alone would pass: only the matte reading around the face and on the cut-out holds it.
    expect(faceGridIsProductMarkV1(face, W, H, clicked, personMatte())).toBe(true);
    expect(clickedFaceIsProductPrint(face, W, H, clicked, personMatte())).toBe(false);
  });

  it('a held printed-face product touching a person-called doll is released through the click (held on main)', async () => {
    const { promoted, after, candidate, matteAsked } = await clickHeld({
      ...PERSON_HOLD, faceGrid: printedFace,
      personMatte: ({ W: w, H: h, minY, maxX, maxY }: ProductFrame) =>
        fill(new Uint8Array(w * h), w, h, maxX + 0.5 / w, Math.max(0, minY - 0.05), Math.min(1, maxX + 0.25), Math.min(1, maxY + 0.05)),
    });
    expect(matteAsked).toBe(true);
    expect(promoted).toBe(true);
    expect(after).toMatchObject({ status: 'succeeded' });
    expect(candidate).toBeTruthy();
  });
});
