import { createHash } from 'node:crypto';

import { describe, expect, it } from 'vitest';

import { GeneralImageRegionAdmissionError, GeneralImageTaskRegionRegistry, executeGeneralImageRegionChain, generalImageRegionRefusalReason } from './taskRegionRegistry';

const source = (bytes: readonly number[], id = 'source', width = 2, height = 1) => ({ id, name: id, role: 'source' as const, width, height, rgbaBase64: Buffer.from(bytes).toString('base64') });
const mask = (alpha: readonly number[]) => ({ id: 'mask', name: 'mask', role: 'mask' as const, width: alpha.length, height: 1, rgbaBase64: Buffer.from(alpha.flatMap(value => [0, 0, 0, value])).toString('base64') });
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');

describe('task-local SAM region registry', () => {
  it('pins every raw task asset and keeps raw regions separate from effective edit support', () => {
    const original = source([10, 20, 30, 255, 40, 50, 60, 255]);
    const registry = new GeneralImageTaskRegionRegistry('task', [original, mask([255, 0])]);
    expect(registry.matchesAssets([original, mask([255, 0])])).toBe(true);
    expect(registry.matchesAssets([source([9, 20, 30, 255, 40, 50, 60, 255]), mask([255, 0])])).toBe(false);
    const regionAlpha = Uint8Array.from([255, 255]);
    registry.useIntentEpoch(1);
    const admitted = registry.admitNative([{
      id: 'region_one', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from([10, 20, 30, 255, 40, 50, 60, 255])), maskSha256: digest(regionAlpha), width: 2, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'a'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 2, height: 1 }, coverage: 1, score: 0.9, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(regionAlpha).toString('base64'),
    }]);
    expect(Buffer.from(admitted[0]!.alpha8Base64, 'base64')).toEqual(Buffer.from([255, 255]));
    expect(registry.reference('region_one')).not.toHaveProperty('alpha8Base64');
    expect(Buffer.from(registry.effectiveMaskAsset('region_one')!.rgbaBase64, 'base64')).toEqual(Buffer.from([0, 0, 0, 255, 0, 0, 0, 0]));
  });

  it('keeps derived inversions raw and intersects only the effective edit area', () => {
    const sourceBytes = [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255];
    const registry = new GeneralImageTaskRegionRegistry('task', [source(sourceBytes, 'source', 3), mask([255, 255, 0])]);
    const first = Uint8Array.from([255, 0, 0]);
    registry.useIntentEpoch(1);
    registry.admitNative([{ id: 'region_one', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(sourceBytes)), maskSha256: digest(first), width: 3, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'b'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1 / 3, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(first).toString('base64') }]);
    const inverse = registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['region_one'] });
    expect(Buffer.from(inverse.alpha8Base64, 'base64')).toEqual(Buffer.from([0, 255, 255]));
    expect(Buffer.from(registry.effectiveMaskAsset(inverse.id)!.rgbaBase64, 'base64')).toEqual(Buffer.from([0,0,0,0, 0,0,0,255, 0,0,0,0]));
  });

  it('retains a protected raw region but refuses an empty effective edit mask', () => {
    const pixels = [1, 2, 3, 255]; const alpha = Uint8Array.from([255]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(pixels, 'source', 1), mask([0])]);
    registry.useIntentEpoch(1);
    registry.admitNative([{ id: 'protected_subject', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(pixels)), maskSha256: digest(alpha), width: 1, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'd'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') }]);
    expect(registry.getRawMask('protected_subject')).toEqual(alpha);
    expect(registry.effectiveMaskAsset('protected_subject')).toBeNull();
  });

  it('refuses empty resources and unknown derived parents', () => {
    const registry = new GeneralImageTaskRegionRegistry('task', [source([1, 2, 3, 255, 4, 5, 6, 255])]);
    registry.useIntentEpoch(1);
    expect(() => registry.admitNative([{ id: 'region_one', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from([1, 2, 3, 255, 4, 5, 6, 255])), maskSha256: digest(Uint8Array.from([0, 0])), width: 2, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'c'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from([0, 0]).toString('base64') }])).toThrow(GeneralImageRegionAdmissionError);
    expect(() => registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['missing'] })).toThrow(GeneralImageRegionAdmissionError);
  });

  it('atomically rejects a native batch with an empty later sibling', () => {
    const bytes = [1, 2, 3, 255]; const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 1)]); registry.useIntentEpoch(1);
    const resource = (id: string, alpha: Uint8Array) => ({ id, taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)), maskSha256: digest(alpha), width: 1, height: 1, provenance: 'model' as const, modelId: 'sam3.1-multiplex', checkpointSha256: 'e'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou' as const, parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') });
    expect(() => registry.admitNative([resource('first', Uint8Array.from([255])), resource('empty', Uint8Array.from([0]))])).toThrow(GeneralImageRegionAdmissionError);
    expect(registry.getRawMask('first')).toBeNull();
    expect(() => registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['first'] })).toThrow(GeneralImageRegionAdmissionError);
    expect(() => registry.admitNative([resource('first', Uint8Array.from([255])), { ...resource('wrong_digest', Uint8Array.from([255])), maskSha256: 'f'.repeat(64) }])).toThrow(GeneralImageRegionAdmissionError);
    expect(registry.reference('first')).toBeNull();
  });

  it('caps repeated refinement reservations on one root before native dispatch', () => {
    const bytes = [1, 2, 3, 255]; const alpha = Uint8Array.from([255]); const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 1)]); registry.useIntentEpoch(1);
    registry.admitNative([{ id: 'root', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)), maskSha256: digest(alpha), width: 1, height: 1, provenance: 'model', modelId: 'sam3.1-multiplex', checkpointSha256: 'f'.repeat(64), version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 1, score: 0.8, scoreKind: 'predicted-iou', parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64') }]);
    expect(registry.reserveRefine('root')).toBe(true);
    expect(registry.reserveRefine('root')).toBe(true);
    expect(registry.reserveRefine('root')).toBe(false);
  });
  it('reserves alpha-record capacity without letting ordinary or foreign admissions spend a hold', () => {
    const bytes = [1,2,3,255,4,5,6,255], alpha = Uint8Array.from([255,0]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); registry.useIntentEpoch(1);
    const resource = (id: string) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:2, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:0.5, score:0.9, scoreKind:'detector-confidence' as const, parentIds:[], overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
    const hold = registry.reserveCapacity(11)!;
    expect(registry.capacity()).toMatchObject({ reservedRegions:11, reservedAlphaBytes:22, remainingRegions:1 });
    registry.admitNative([resource('ordinary')]);
    registry.admitNative([resource('steal')]);
    expect(registry.lastEvictedRegionIds()).toEqual(['ordinary']); expect(registry.reference('ordinary')).toBeNull();
    expect(registry.capacity()).toMatchObject({ regions:1, reservedRegions:11, remainingRegions:0 });
    registry.admitNative([resource('first'),resource('second')],hold,2);
    expect(registry.capacity()).toMatchObject({ regions:3, reservedRegions:9, remainingRegions:0 });
    const other = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); other.useIntentEpoch(1);
    expect(() => other.admitNative([resource('foreign')],hold)).toThrow(GeneralImageRegionAdmissionError);
    registry.releaseCapacity(hold); registry.releaseCapacity(hold);
    expect(registry.capacity()).toMatchObject({ regions:3, reservedRegions:0, remainingRegions:9 });
    expect(() => registry.admitNative([resource('retired')],hold)).toThrow(GeneralImageRegionAdmissionError);
  });
  it('rejects over-allowance and invalid native batches before consuming held records', () => {
    const bytes = [1,2,3,255,4,5,6,255], alpha = Uint8Array.from([255,0]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); registry.useIntentEpoch(1);
    const resource = (id: string) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:2, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:0.5, score:0.9, scoreKind:'detector-confidence' as const, parentIds:[], overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
    const hold = registry.reserveCapacity(11)!;
    expect(() => registry.admitNative([resource('first'),resource('over')],hold,1)).toThrow(GeneralImageRegionAdmissionError);
    expect(registry.reference('first')).toBeNull(); expect(registry.capacity()).toMatchObject({ regions:0,reservedRegions:11 });
    expect(() => registry.admitNative([resource('first'),{...resource('invalid'),maskSha256:'b'.repeat(64)}],hold,2)).toThrow(GeneralImageRegionAdmissionError);
    expect(registry.capacity()).toMatchObject({ regions:0,reservedRegions:11 });
    expect(registry.admitNative([resource('first')],hold,1)[0]?.version).toBe(1);
    registry.derive({kind:'derive',operation:'invert',regionIds:['first']},hold);
    expect(registry.capacity()).toMatchObject({ regions:2,reservedRegions:9 });
    registry.useIntentEpoch(2);
    expect(registry.capacity()).toMatchObject({ regions:0,alphaBytes:0,reservedRegions:0 });
    expect(() => registry.admitNative([{...resource('stale'),intentEpoch:2}],hold)).toThrow(GeneralImageRegionAdmissionError);
  });
  it('evicts the least recently used unnamed region so a thirteenth record fits, keeping the regions the request names', () => {
    const bytes = [1,2,3,255,4,5,6,255], left = Uint8Array.from([255,0]), right = Uint8Array.from([0,255]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]); registry.useIntentEpoch(1);
    const resource = (id: string, alpha = left, parentIds: string[] = []) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:2, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:0.5, score:0.9, scoreKind:'predicted-iou' as const, parentIds, overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
    for (let index = 1; index <= 12; index += 1) registry.admitNative([resource(`r${index}`, index === 2 ? right : left)]);
    expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:24, remainingRegions:0 });
    expect(registry.reference('r3')).not.toBeNull();
    const union = registry.derive({ kind:'derive', operation:'union', regionIds:['r1','r2'] });
    expect(Buffer.from(union.alpha8Base64, 'base64')).toEqual(Buffer.from([255,255]));
    expect(registry.lastEvictedRegionIds()).toEqual(['r4']);
    expect(registry.reference('r4')).toBeNull(); expect(registry.getRawMask('r4')).toBeNull();
    expect(registry.reference('r1')).not.toBeNull(); expect(registry.reference('r2')).not.toBeNull(); expect(registry.reference('r3')).not.toBeNull();
    expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:24 });
    registry.admitNative([resource('fresh')]);
    expect(registry.lastEvictedRegionIds()).toEqual(['r5']);
    expect(() => registry.derive({ kind:'derive', operation:'invert', regionIds:['r4'] })).toThrow('unknown-region');
    expect(() => registry.derive({ kind:'derive', operation:'subtract', regionIds:['r1','r3'] })).toThrow('empty-region');
    expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:24 });
  });
  it('never evicts handles held by a live capacity hold or an in-flight refinement, keeps a shared root refinement count, and refuses only when pins leave no room', () => {
    const bytes = [1,2,3,255], alpha = Uint8Array.from([255]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 1)]); registry.useIntentEpoch(1);
    const resource = (id: string, parentIds: string[] = []) => ({ id, taskId:'task', intentEpoch:1, sourceAssetId:'source', sourceSha256:digest(Buffer.from(bytes)), maskSha256:digest(alpha), width:1, height:1, provenance:'model' as const, modelId:'sam', checkpointSha256:'a'.repeat(64), version:1, bounds:{x:0,y:0,width:1,height:1}, coverage:1, score:0.9, scoreKind:'predicted-iou' as const, parentIds, overlayPreviewId:null, alpha8Base64:Buffer.from(alpha).toString('base64') });
    registry.admitNative([resource('root')]);
    expect(registry.reserveRefine('root')).toBe(true);
    registry.admitNative([resource('child', ['root'])]);
    const hold = registry.reserveCapacity(10)!;
    for (const batch of [['h1','h2','h3','h4'],['h5','h6','h7','h8'],['h9','h10']]) registry.admitNative(batch.map(id => resource(id)), hold);
    expect(registry.capacity()).toMatchObject({ regions:12, reservedRegions:0 });
    registry.admitNative([resource('x')]);
    expect(registry.lastEvictedRegionIds()).toEqual(['child']);
    expect(registry.reserveRefine('root')).toBe(true); expect(registry.reserveRefine('root')).toBe(false);
    registry.admitNative([resource('y')]);
    expect(registry.lastEvictedRegionIds()).toEqual(['x']);
    expect(() => registry.admitNative([resource('a'),resource('b')])).toThrow('capacity');
    expect(registry.reference('y')).not.toBeNull(); expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:12 });
    registry.releaseRegion('root'); registry.releaseRegion('root');
    registry.admitNative([resource('z')]);
    expect(registry.lastEvictedRegionIds()).toEqual(['root']);
    registry.releaseCapacity(hold);
    registry.admitNative([resource('w')]);
    expect(registry.lastEvictedRegionIds()).toEqual(['h1']);
    expect(registry.capacity()).toMatchObject({ regions:12, alphaBytes:12, reservedRegions:0 });
  });

  it('allows a single combined all-instances union mask in a region chain while still stopping on ambiguous multi-instance results', async () => {
    const bytes = [1, 2, 3, 255, 4, 5, 6, 255], alpha = Uint8Array.from([255, 0]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes)]);
    registry.useIntentEpoch(1);
    const unionRegion = {
      id: 'region_1_1', taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
      maskSha256: digest(alpha), width: 2, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
      version: 1, bounds: { x: 0, y: 0, width: 1, height: 1 }, coverage: 0.5, score: 0.85, scoreKind: 'detector-confidence' as const,
      detectionUnion: { basis: 'all-instances' as const, instances: 5, detectedCount: 5, inferredCount: 0 },
      parentIds: [], overlayPreviewId: null, alpha8Base64: Buffer.from(alpha).toString('base64'),
    };
    registry.admitNative([unionRegion]);
    const proposal = {
      kind: 'chain' as const,
      steps: [{
        id: '$1' as const,
        operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'text' as const, text: 'red text', exemplarBox: null } },
        minCoverage: 0.1, maxCoverage: 0.9, minScore: 0.5, scoreKind: 'detector-confidence' as const,
      }],
      edit: { stepId: '$1' as const, prompt: 'LOCAL EDIT: remove the red text.' },
      explanation: 'Remove red text in one chained step.',
    };
    const combined = await executeGeneralImageRegionChain(
      proposal,
      registry,
      async () => ({ regions: [unionRegion], evictedRegionIds: [], outcome: { kind: 'instances', matchedCount: 5, returnedCount: 1, hasMore: true } }),
      new AbortController().signal,
    );
    expect(combined.targetRegionId).toBe('region_1_1');

    const plainRegion = { ...unionRegion, id: 'region_2_1', detectionUnion: undefined };
    registry.admitNative([plainRegion]);
    const ambiguous = await executeGeneralImageRegionChain(
      proposal,
      registry,
      async () => ({ regions: [plainRegion], evictedRegionIds: [], outcome: { kind: 'instances', matchedCount: 2, returnedCount: 1, hasMore: true } }),
      new AbortController().signal,
    );
    expect(ambiguous.targetRegionId).toBeNull();
  });

  it('selects the all-instances union in a region chain even when individual sample panes accompany it with higher scores', async () => {
    const bytes = [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255];
    const unionAlpha = Uint8Array.from([255, 255, 255, 0]);
    const singleAlpha = Uint8Array.from([255, 0, 0, 0]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 4)]);
    registry.useIntentEpoch(1);
    const base = {
      taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
      width: 4, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
      version: 1, scoreKind: 'detector-confidence' as const, parentIds: [] as readonly string[], overlayPreviewId: null,
    };
    const unionRegion = {
      ...base, id: 'region_1_1', maskSha256: digest(unionAlpha), bounds: { x: 0, y: 0, width: 3, height: 1 },
      coverage: 0.75, score: 0.82,
      detectionUnion: { basis: 'all-instances' as const, instances: 48, detectedCount: 44, inferredCount: 4 },
      alpha8Base64: Buffer.from(unionAlpha).toString('base64'),
    };
    const samplePane = {
      ...base, id: 'region_1_2', maskSha256: digest(singleAlpha), bounds: { x: 0, y: 0, width: 1, height: 1 },
      coverage: 0.25, score: 0.96,
      alpha8Base64: Buffer.from(singleAlpha).toString('base64'),
    };
    registry.admitNative([unionRegion, samplePane]);
    const proposal = {
      kind: 'chain' as const,
      steps: [{
        id: '$1' as const,
        operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'text' as const, text: 'locker window', exemplarBox: null } },
        minCoverage: 0.1, maxCoverage: 0.9, minScore: 0.5, scoreKind: 'detector-confidence' as const,
      }],
      edit: { stepId: '$1' as const, prompt: 'LOCAL EDIT: make all locker glass interiors look real.' },
      explanation: 'Edit all locker panes together.',
    };
    const result = await executeGeneralImageRegionChain(
      proposal,
      registry,
      async () => ({
        regions: [unionRegion, samplePane],
        evictedRegionIds: [],
        outcome: { kind: 'instances', matchedCount: 48, returnedCount: 2, hasMore: true },
      }),
      new AbortController().signal,
    );
    expect(result.targetRegionId).toBe('region_1_1');
    expect(result.feedback).toContain('combined into all-instances union region_1_1');
    expect(result.feedback).not.toContain('additional masks omitted');
  });

  it('refuses planner dilation on an already-grown deterministic overlay-text mask and preserves non-dilate operations', async () => {
    const bytes = [1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255, 10, 11, 12, 255];
    const textAlpha = Uint8Array.from([255, 255, 0, 0]);
    const otherAlpha = Uint8Array.from([0, 255, 0, 0]);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', 4)]);
    registry.useIntentEpoch(1);
    const base = {
      taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
      width: 4, height: 1, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
      version: 1, scoreKind: 'detector-confidence' as const, parentIds: [] as readonly string[], overlayPreviewId: null,
    };
    const grownText = {
      ...base, id: 'region_1_1', maskSha256: digest(textAlpha), bounds: { x: 0, y: 0, width: 2, height: 1 },
      coverage: 0.5, score: 0.85, alreadyGrown: true as const,
      detectionUnion: { basis: 'all-instances' as const, instances: 4, detectedCount: 4, inferredCount: 0 },
      alpha8Base64: Buffer.from(textAlpha).toString('base64'),
    };
    const plainOther = {
      ...base, id: 'region_1_2', maskSha256: digest(otherAlpha), bounds: { x: 1, y: 0, width: 1, height: 1 },
      coverage: 0.25, score: 0.9, alpha8Base64: Buffer.from(otherAlpha).toString('base64'),
    };
    registry.admitNative([grownText, plainOther]);
    expect(registry.reference('region_1_1')).toMatchObject({ alreadyGrown: true });

    let caught: unknown;
    try {
      registry.derive({ kind: 'derive', operation: 'dilate', regionIds: ['region_1_1'], radiusPx: 8 });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(GeneralImageRegionAdmissionError);
    expect(generalImageRegionRefusalReason(caught)).toBe('already-grown');

    // Subtracting a sub-region still carries alreadyGrown so a subsequent dilate is also refused.
    const subtracted = registry.derive({ kind: 'derive', operation: 'subtract', regionIds: ['region_1_1', 'region_1_2'] });
    expect(subtracted.alreadyGrown).toBe(true);
    expect(() => registry.derive({ kind: 'derive', operation: 'dilate', regionIds: [subtracted.id], radiusPx: 4 })).toThrow('already-grown');

    // Inverting clears alreadyGrown (the inverted background is not a grown text halo).
    const inverted = registry.derive({ kind: 'derive', operation: 'invert', regionIds: ['region_1_1'] });
    expect(inverted.alreadyGrown).toBeUndefined();
    expect(() => registry.derive({ kind: 'derive', operation: 'dilate', regionIds: [inverted.id], radiusPx: 1 })).not.toThrow();

    // A region-chain that attempts to dilate an already-grown text mask stops with an explicit note and retains the single-grown region.
    const chainProposal = {
      kind: 'chain' as const,
      steps: [
        { id: '$1' as const, operation: { kind: 'segment' as const, sourceAssetId: 'source', modelId: 'sam', prompt: { kind: 'text' as const, text: 'watermark', exemplarBox: null } }, minCoverage: 0.1, maxCoverage: 0.9, minScore: 0.5, scoreKind: 'detector-confidence' as const },
        { id: '$2' as const, operation: { kind: 'derive' as const, operation: 'dilate' as const, regionIds: ['$1'], radiusPx: 8 }, minCoverage: 0.1, maxCoverage: 0.95, minScore: null, scoreKind: null },
      ],
      edit: { stepId: '$2' as const, prompt: 'LOCAL EDIT: remove the red watermark.' },
      explanation: 'Find watermark then dilate.',
    };
    const chainResult = await executeGeneralImageRegionChain(
      chainProposal,
      registry,
      async operation => {
        if (operation.kind === 'segment') {
          return { regions: [grownText], evictedRegionIds: [], outcome: { kind: 'instances', matchedCount: 4, returnedCount: 1, hasMore: true } };
        }
        return null;
      },
      new AbortController().signal,
    );
    expect(chainResult.targetRegionId).toBeNull();
    expect(chainResult.regions.map(region => region.id)).toEqual(['region_1_1']);
    expect(chainResult.feedback).toMatch(/already-grown/i);
    expect(chainResult.feedback).toContain('region_1_1');
  });

  it('resolves overlayTextFootprint from geometric-box SAM detections and derived targets while capping coverage', () => {
    const width = 20, height = 10;
    const bytes = new Array(width * height * 4).fill(255);
    const registry = new GeneralImageTaskRegionRegistry('task', [source(bytes, 'source', width, height)]);
    registry.useIntentEpoch(1);
    const makeAlpha = (x0: number, x1: number) => {
      const alpha = new Uint8Array(width * height);
      for (let y = 2; y < 5; y++) for (let x = x0; x < x1; x++) alpha[y * width + x] = 255;
      return alpha;
    };
    const cap1 = makeAlpha(1, 5);
    const cap2 = makeAlpha(7, 11);
    const huge = new Uint8Array(width * height).fill(255);
    const base = {
      taskId: 'task', intentEpoch: 1, sourceAssetId: 'source', sourceSha256: digest(Buffer.from(bytes)),
      width, height, provenance: 'model' as const, modelId: 'sam', checkpointSha256: 'a'.repeat(64),
      version: 1, scoreKind: 'predicted-iou' as const, parentIds: [] as readonly string[], overlayPreviewId: null,
    };
    // No regions yet -> null footprint.
    expect(registry.overlayTextFootprint()).toBeNull();
    registry.admitNative([
      { ...base, id: 'region_1_1', maskSha256: digest(cap1), bounds: { x: 1, y: 2, width: 4, height: 3 }, coverage: 0.06, score: 0.88, alpha8Base64: Buffer.from(cap1).toString('base64') },
      { ...base, id: 'region_1_2', maskSha256: digest(cap2), bounds: { x: 7, y: 2, width: 4, height: 3 }, coverage: 0.06, score: 0.86, alpha8Base64: Buffer.from(cap2).toString('base64') },
      { ...base, id: 'region_1_3', maskSha256: digest(huge), bounds: { x: 0, y: 0, width, height }, coverage: 1, score: 0.9, alpha8Base64: Buffer.from(huge).toString('base64') },
    ]);
    // Geometric-box SAM detections without alreadyGrown still provide a bounded footprint.
    const fallback = registry.overlayTextFootprint();
    expect(fallback).not.toBeNull();
    expect(fallback![2 * width + 8]).toBe(255);
    // A derived union/dilate target region on the original is returned when explicitly targeted.
    const combined = registry.derive({ kind: 'derive', operation: 'union', regionIds: ['region_1_1', 'region_1_2'] });
    const targeted = registry.overlayTextFootprint(combined.id)!;
    expect(targeted[2 * width + 2]).toBe(255);
    expect(targeted[2 * width + 8]).toBe(255);
    // Oversized (>= 35%) targets are never returned as an overlay stroke footprint.
    expect(registry.overlayTextFootprint('region_1_3')![0]).toBe(0);
  });
});
