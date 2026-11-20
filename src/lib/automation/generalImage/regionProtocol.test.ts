import { describe, expect, it } from 'vitest';
import { SAM31_MAX_TEXT_CANDIDATES, SAM31_MAX_TEXT_CHARACTERS, SAM31_MAX_UNION_INSTANCES, SAM31_MODEL_ID } from '@/lib/segmentation/sam31Protocol';
import { GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS, GENERAL_IMAGE_REGION_MAX_TEXT_DETECTIONS, GENERAL_IMAGE_REGION_MAX_UNION_INSTANCES, parseGeneralImageRegionOperation, parseGeneralImageRegionPrompt, parseGeneralImageRegionReference, parseGeneralImageRegionResource } from './regionProtocol';

describe('text region prompt admission', () => {
  it('matches the fixed native SAM 3.1 text limit and rejects the first oversized request', () => {
    expect(GENERAL_IMAGE_REGION_MAX_TEXT_CHARACTERS).toBe(SAM31_MAX_TEXT_CHARACTERS);
    const atLimit = { kind: 'text', text: 'x'.repeat(SAM31_MAX_TEXT_CHARACTERS), exemplarBox: null };
    const tooLong = { ...atLimit, text: `${atLimit.text}x` };
    expect(parseGeneralImageRegionPrompt(atLimit)).toEqual(atLimit);
    expect(parseGeneralImageRegionPrompt(tooLong)).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...atLimit, text: ' '.repeat(SAM31_MAX_TEXT_CHARACTERS) })).toBeNull();
    expect(parseGeneralImageRegionOperation({ kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: atLimit })).toMatchObject({ modelId: SAM31_MODEL_ID, prompt: atLimit });
    expect(parseGeneralImageRegionOperation({ kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: tooLong })).toBeNull();
  });
});

describe('a labelled box', () => {
  const labelled = { kind: 'geometric', foreground: [], background: [], box: [[0.1, 0.1], [0.9, 0.9]], label: 'pressure cooker' };
  it('admits a bounded nonblank label only with a box, and keeps bodies without one unchanged', () => {
    expect(parseGeneralImageRegionPrompt(labelled)).toEqual(labelled);
    const { label: _label, ...plain } = labelled;
    expect(parseGeneralImageRegionPrompt(plain)).toEqual(plain);
    expect(parseGeneralImageRegionPrompt({ ...labelled, label: 'x'.repeat(SAM31_MAX_TEXT_CHARACTERS) })).not.toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...labelled, label: 'x'.repeat(SAM31_MAX_TEXT_CHARACTERS + 1) })).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...labelled, label: '   ' })).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...labelled, label: null })).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...labelled, label: 3 })).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...labelled, box: null, foreground: [[0.5, 0.5]] })).toBeNull();
    expect(parseGeneralImageRegionPrompt({ ...labelled, name: 'pot' })).toBeNull();
    expect(parseGeneralImageRegionPrompt({ kind: 'text', text: 'pot', exemplarBox: null, label: 'pot' })).toBeNull();
  });
  it('rides a segment operation but never a refinement', () => {
    expect(parseGeneralImageRegionOperation({ kind: 'segment', sourceAssetId: 'source', modelId: SAM31_MODEL_ID, prompt: labelled })).toMatchObject({ prompt: { label: 'pressure cooker' } });
    expect(parseGeneralImageRegionOperation({ kind: 'refine', regionId: 'region_1_1', prompt: labelled })).toBeNull();
    const { label: _label, ...plain } = labelled;
    expect(parseGeneralImageRegionOperation({ kind: 'refine', regionId: 'region_1_1', prompt: plain })).not.toBeNull();
  });
});

describe('region reliability and detection unions on the wire', () => {
  const reference = { id: 'region_1_1', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: 'a'.repeat(64), maskSha256: 'b'.repeat(64), width: 4, height: 4, provenance: 'model', modelId: SAM31_MODEL_ID, checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 4, height: 4 }, coverage: 0.5, score: 0.9, scoreKind: 'detector-confidence', parentIds: [], overlayPreviewId: null };
  const derived = { ...reference, id: 'region_2', provenance: 'derived', modelId: 'derived', checkpointSha256: null, score: null, scoreKind: null, parentIds: ['region_1_1'] };
  it('pins the browser copy of the text answer and union caps to the native ones', () => {
    expect(GENERAL_IMAGE_REGION_MAX_TEXT_DETECTIONS).toBe(SAM31_MAX_TEXT_CANDIDATES);
    expect(GENERAL_IMAGE_REGION_MAX_UNION_INSTANCES).toBe(SAM31_MAX_UNION_INSTANCES);
  });
  it('parses records without the new fields as before and carries them exactly when present', () => {
    expect(parseGeneralImageRegionReference(reference)).toEqual(reference);
    expect(parseGeneralImageRegionReference(derived)).toEqual(derived);
    const marked = { ...reference, unreliable: true, detectionUnion: { basis: 'name-cross-check', instances: 6 } };
    expect(parseGeneralImageRegionReference(marked)).toEqual(marked);
    expect(parseGeneralImageRegionResource({ ...marked, alpha8Base64: Buffer.alloc(15).toString('base64') })).toBeNull();
    expect(parseGeneralImageRegionResource({ ...marked, alpha8Base64: Buffer.alloc(16).toString('base64') })).toEqual({ ...marked, alpha8Base64: Buffer.alloc(16).toString('base64') });
    expect(parseGeneralImageRegionReference({ ...reference, detectionUnion: { basis: 'all-instances', instances: 47 } })).not.toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, detectionUnion: { basis: 'all-instances', instances: 128 } })).not.toBeNull();
  });
  it('refuses unknown keys, malformed values and fields a derived region cannot carry', () => {
    expect(parseGeneralImageRegionReference({ ...reference, roughness: 31 })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, unreliable: false })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, unreliable: 'yes' })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, detectionUnion: { basis: 'box', instances: 1 } })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, detectionUnion: { basis: 'all-instances', instances: 129 } })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, detectionUnion: { basis: 'all-instances', instances: 0 } })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, detectionUnion: { basis: 'all-instances', instances: 2, extra: true } })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, scoreKind: 'predicted-iou', detectionUnion: { basis: 'name-cross-check', instances: 1 } })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, scoreKind: 'predicted-iou', unreliable: true })).not.toBeNull();
    expect(parseGeneralImageRegionReference({ ...derived, unreliable: true })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...derived, detectionUnion: { basis: 'all-instances', instances: 2 } })).toBeNull();
  });

  it('admits alreadyGrown: true on model and derived regions and rejects non-true values', () => {
    const grownModel = { ...reference, alreadyGrown: true as const };
    const grownDerived = { ...derived, alreadyGrown: true as const };
    expect(parseGeneralImageRegionReference(grownModel)).toEqual(grownModel);
    expect(parseGeneralImageRegionReference(grownDerived)).toEqual(grownDerived);
    expect(parseGeneralImageRegionResource({ ...grownModel, alpha8Base64: Buffer.alloc(16).toString('base64') })).toEqual({ ...grownModel, alpha8Base64: Buffer.alloc(16).toString('base64') });
    expect(parseGeneralImageRegionReference({ ...reference, alreadyGrown: false })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...reference, alreadyGrown: 'yes' })).toBeNull();
    expect(parseGeneralImageRegionReference({ ...derived, alreadyGrown: false })).toBeNull();
  });
});
