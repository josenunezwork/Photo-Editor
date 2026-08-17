import { describe, expect, it } from 'vitest';
import { CREATIVE_STUDIO_V1, digestCreativeStudioArtifactV1, type BrandPolicyV1, type DesignCandidateSpecV1 } from '../contracts';
import { buildStudioEvidencePackV1, createStudioEvidenceCaptureV1, verifyStudioEvidencePackV1 } from './builder';
import { createCreativeStudioEvaluationCorpusV1 } from './rubric';

const digest = (character: string): string => character.repeat(64);
const source = { sourceDigest: digest('a'), sourceRevision: 7 } as const;
const briefDigest = digest('b');
const candidate: DesignCandidateSpecV1 = Object.freeze({
  version: CREATIVE_STUDIO_V1,
  kind: 'design-candidate-spec',
  briefDigest,
  brandPolicyDigest: null,
  referenceBoardDigest: digest('c'),
  source,
  directionDigest: digest('d'),
  canvasWidth: 1200,
  canvasHeight: 1500,
  elements: Object.freeze([{ role: 'headline' as const, x: 100, y: 120, width: 800, height: 180, values: Object.freeze([{ name: 'color', value: '#ffffff' }]) }]),
});
const brand: BrandPolicyV1 = Object.freeze({
  version: CREATIVE_STUDIO_V1,
  kind: 'brand-policy',
  summary: 'Example policy',
  allowedColors: Object.freeze(['#ffffff', '#000000']),
  allowedFontFamilies: Object.freeze(['Inter']),
  rules: Object.freeze(['Use contrast']),
});
const scene = Object.freeze({
  documentWidth: 1200,
  documentHeight: 1500,
  layoutFrames: Object.freeze([{ x: 100, y: 120, width: 800, height: 180 }]),
  textBoxes: Object.freeze([{ frame: { x: 100, y: 120, width: 800, height: 180 }, overflow: false, fontFamily: 'Inter', foregroundColor: '#ffffff', backgroundColor: '#000000' }]),
  layerTypeCounts: Object.freeze({ raster: 1, group: 0, adjustment: 0, text: 1, vector: 0 }),
  editableLayerCount: 2,
  flattenedLayerCount: 0,
  safeZones: Object.freeze([{ x: 60, y: 60, width: 1080, height: 1380 }]),
  sourceCoverageBp: 9500,
  alignmentErrorBp: 20,
  spacingDeviationBp: 30,
  usedColors: Object.freeze(['#ffffff', '#000000']),
  usedFontFamilies: Object.freeze(['Inter']),
  completeness: Object.freeze({ textBoxes: true, contrast: true, palette: true, fontFamilies: true, layoutFrames: true, safeZones: true }),
});
const color = Object.freeze({ workingSpace: 'linear-srgb' as const, workingPrecision: 'float16' as const, displaySpace: 'srgb' as const, sourceProfile: 'declared-srgb' as const, profileFingerprint: null });
function capture(width = 1200, height = 1500) { const bytes = new Uint8Array(24); bytes.set([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]); bytes.set([0x49, 0x48, 0x44, 0x52], 12); bytes[16] = width >>> 24; bytes[17] = width >>> 16; bytes[18] = width >>> 8; bytes[19] = width; bytes[20] = height >>> 24; bytes[21] = height >>> 16; bytes[22] = height >>> 8; bytes[23] = height; return createStudioEvidenceCaptureV1({ bytes, width, height, mediaType: 'image/png' })!; }

describe('StudioEvidencePackV1', () => {
  it('binds image manifests to source, brief, and candidate while retaining no bytes or text content', async () => {
    const pack = await buildStudioEvidencePackV1({ source, briefDigest, candidate, brandPolicy: null, scene, color, images: [
      { role: 'full', width: 1200, height: 1500, mediaType: 'image/png', capture: capture() },
      { role: 'diff', width: 1200, height: 1500, mediaType: 'image/png', capture: capture() },
    ] });
    expect(pack).not.toBeNull();
    expect(pack?.candidateDigest).toBe(await digestCreativeStudioArtifactV1(candidate));
    expect(pack?.images).toHaveLength(2);
    expect(JSON.stringify(pack)).not.toContain('1,2,3');
    expect(JSON.stringify(pack)).not.toContain('New text');
    expect(pack?.checks.filter((item) => item.id !== 'brand-palette' && item.id !== 'brand-font').every((item) => item.status === 'pass')).toBe(true);
    expect(pack?.authority).toBe('read-only-advisory');
  });

  it('uses a single aggregate budget and records excluded image digests', async () => {
    const pack = await buildStudioEvidencePackV1({ source, briefDigest, candidate, brandPolicy: null, scene, color, aggregateByteBudget: 30, images: [
      { role: 'full', width: 1200, height: 1500, mediaType: 'image/png', capture: capture() },
      { role: 'crop', cropOrdinal: 0, width: 300, height: 300, mediaType: 'image/png', capture: capture(300, 300) },
    ] });
    expect(pack?.aggregateByteLength).toBe(24);
    expect(pack?.images.map((image) => image.role)).toEqual(['full']);
    expect(pack?.excludedImageDigests).toHaveLength(1);
  });

  it('marks unknown visual conditions unmeasurable rather than inventing a pass', async () => {
    const unknownScene = { ...scene, textBoxes: Object.freeze([{ ...scene.textBoxes[0]!, overflow: null, foregroundColor: null, backgroundColor: null }]), safeZones: Object.freeze([]), sourceCoverageBp: null, alignmentErrorBp: null, spacingDeviationBp: null, usedColors: Object.freeze([]), usedFontFamilies: Object.freeze([]) };
    const pack = await buildStudioEvidencePackV1({ source, briefDigest, candidate, brandPolicy: null, scene: unknownScene, color, images: [{ role: 'full', width: 1200, height: 1500, mediaType: 'image/png', capture: capture() }] });
    expect(pack?.checks.filter((item) => item.status === 'unmeasurable').map((item) => item.id)).toEqual(expect.arrayContaining(['text-fit', 'safe-insets', 'contrast', 'source-coverage', 'alignment', 'spacing', 'brand-palette', 'brand-font']));
  });

  it('keeps the evaluation corpus explicit about human proof still required', () => {
    const corpus = createCreativeStudioEvaluationCorpusV1();
    expect(corpus.cases.every((item) => item.humanReviewRequired)).toBe(true);
    expect(corpus.claimExclusions).toContain('senior-designer-quality');
    expect(corpus.humanDimensions).toContain('client-readiness');
  });

  it('rejects accessors and detects a post-build digest mismatch', async () => {
    const hostile = Object.defineProperty({ source, briefDigest, candidate, brandPolicy: null, images: [], scene, color }, 'images', { enumerable: true, get: () => [] });
    await expect(buildStudioEvidencePackV1(hostile)).resolves.toBeNull();
    const pack = await buildStudioEvidencePackV1({ source, briefDigest, candidate, brandPolicy: null, scene, color, images: [{ role: 'full', width: 1200, height: 1500, mediaType: 'image/png', capture: capture() }] });
    expect(await verifyStudioEvidencePackV1(pack)).not.toBeNull();
    expect(await verifyStudioEvidencePackV1({ ...pack!, aggregateByteLength: 99 })).toBeNull();
  });
});
