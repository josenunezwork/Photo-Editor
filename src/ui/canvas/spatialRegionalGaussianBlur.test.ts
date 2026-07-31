import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

import { createRasterLayer } from '@/model/Layer';
import { sourceToDocumentPoint } from '@/lib/layerTransform';
import { OpExecutor } from '@/engine/ops/executor';
import { createCanvasActionOutcome } from './CanvasActionsContext';
import {
  commitSpatialRegionalGaussianBlurResourceTransaction,
  regionalGaussianBlurCoverageAtSourcePixel,
  regionalGaussianBlurMaskCoordinatesAtSourcePixel,
  regionalGaussianBlurMaskOverlapsSource,
  regionalGaussianBlurOutsideMaskBytesMatch,
  regionalGaussianBlurSourceFitsBound,
  validateRegionalGaussianBlurMask,
  SpatialRegionalGaussianBlurIntegrityError,
  parseSpatialRegionalGaussianBlurApprovedRequest,
} from './spatialRegionalGaussianBlur';
import type { SpatialRegionalGaussianBlurRequestSnapshot } from './spatialRegionalGaussianBlur';

const lease = Object.freeze({ documentId: 'document-1', assertActive: () => undefined });
function request(alpha8: Uint8Array, width: number, height: number): SpatialRegionalGaussianBlurRequestSnapshot {
  return { alpha8, width, height, expectedDocumentId: 'document-1', expectedDocumentRevision: 7, activeRasterLayerId: 'layer-1', lease };
}
function pixels(width: number, height: number, data = Uint8Array.from({ length: width * height * 4 }, (_v, i) => i + 3)) {
  return { width, height, data };
}
function approvedRequest(overrides: Record<string, unknown> = {}) {
  return { alpha8: Uint8Array.of(0, 255, 0, 0), width: 2, height: 2, expectedDocumentId: 'document-1', expectedDocumentRevision: 7, activeRasterLayerId: 'layer-1', lease, approvedMaskAuthority: { capability: {}, context: {}, hashMask: async () => 'a'.repeat(64) }, ...overrides };
}

describe('reviewed Regional Blur canvas safety', () => {
  it('strictly detaches the approved eight-key request without invoking hostile fields', () => {
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(approvedRequest())).not.toBeNull();
    const accessor = approvedRequest(); Object.defineProperty(accessor, 'alpha8', { enumerable: true, get: () => { throw new Error('read'); } });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(accessor)).toBeNull();
    expect(parseSpatialRegionalGaussianBlurApprovedRequest({ ...approvedRequest(), extra: true })).toBeNull();
    const missing = approvedRequest(); delete (missing as { approvedMaskAuthority?: unknown }).approvedMaskAuthority;
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(missing)).toBeNull();
    let reads = 0;
    const proxy = new Proxy(approvedRequest(), { getOwnPropertyDescriptor() { reads += 1; throw new Error('stateful proxy'); }, get() { throw new Error('must not get'); } });
    expect(parseSpatialRegionalGaussianBlurApprovedRequest(proxy)).toBeNull();
    expect(reads).toBeGreaterThan(0);
  });
  it('rejects oversized or malformed source metadata before a caller can read back pixels', () => {
    let readbacks = 0;
    const readLayerPixelsSrgb = () => { readbacks += 1; return pixels(1, 1); };
    const run = (width: unknown, height: unknown) => {
      if (!regionalGaussianBlurSourceFitsBound(width, height)) return null;
      return readLayerPixelsSrgb();
    };
    expect(run(8_388_609, 1)).toBeNull();
    expect(run(1, 8_388_609)).toBeNull();
    expect(run(Number.MAX_SAFE_INTEGER, 2)).toBeNull();
    expect(readbacks).toBe(0);
    expect(run(2, 2)).not.toBeNull();
    expect(readbacks).toBe(1);
  });

  it('cannot assimilate a polluted inherited then for every reviewed async outcome boundary', async () => {
    const inheritedThen = Object.getOwnPropertyDescriptor(Object.prototype, 'then');
    let thenCalls = 0;
    Object.defineProperty(Object.prototype, 'then', {
      configurable: true,
      value: (resolve: (value: unknown) => void) => { thenCalls += 1; resolve({ status: 'substituted' }); },
    });
    const contentAware = async () => createCanvasActionOutcome({ documentRevisionAfter: 1, documentRevisionBefore: 1, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
    const opaqueCover = async () => createCanvasActionOutcome({ documentRevisionAfter: 2, documentRevisionBefore: 2, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
    const regionalBlur = async () => createCanvasActionOutcome({ documentRevisionAfter: 3, documentRevisionBefore: 3, reason: 'no-op', sideEffect: 'document', status: 'no-op' });
    try {
      for (const boundary of [contentAware, opaqueCover, regionalBlur]) {
        const outcome = await boundary();
        expect(outcome.status).toBe('no-op');
        expect(Object.getPrototypeOf(outcome)).toBeNull();
        expect(Object.isFrozen(outcome)).toBe(true);
      }
      expect(thenCalls).toBe(0);
    } finally {
      if (inheritedThen) Object.defineProperty(Object.prototype, 'then', inheritedThen);
      else delete (Object.prototype as { then?: unknown }).then;
    }
  });

  it('releases every acquired blur framebuffer when a pass or fixed-mix program faults', () => {
    const direct = (OpExecutor.prototype as unknown as {
      applyGaussianBlurDirect: (source: unknown, width: number, height: number, sx: number, sy: number, premultiply: boolean, unpremultiply: boolean) => unknown;
    }).applyGaussianBlurDirect;
    const firstPass = { texture: { width: 2, height: 2 } };
    const directReleases: unknown[] = [];
    const directExecutor = {
      pool: { release: (value: unknown) => directReleases.push(value) },
      applyGaussianPass: (() => { let calls = 0; return () => { calls += 1; if (calls === 1) return firstPass; throw new Error('second pass fault'); }; })(),
      copyToTemp: () => { throw new Error('not reached'); },
    };
    expect(() => direct.call(directExecutor, {}, 2, 2, 8, 8, true, true)).toThrow('second pass fault');
    expect(directReleases).toEqual([firstPass]);

    const fixed = (OpExecutor.prototype as unknown as {
      applyFixedRegionalGaussianBlur: (source: { width: number; height: number }, mask: unknown, document: readonly [number, number], offset: readonly [number, number], size: readonly [number, number], rotation: number) => unknown;
    }).applyFixedRegionalGaussianBlur;
    const blurred = { texture: {} };
    const target = { bind: () => undefined };
    const releases: unknown[] = [];
    const fixedExecutor = {
      applyGaussianBlurDirect: () => blurred,
      pool: { acquire: () => target, release: (value: unknown) => releases.push(value) },
      program: () => { throw new Error('program fault'); },
    };
    expect(() => fixed.call(fixedExecutor, { width: 2, height: 2 }, {}, [2, 2], [0, 0], [2, 2], 0)).toThrow('program fault');
    expect(releases).toEqual([target, blurred]);
  });

  it('maps source centres through identity, offset, rotation, and non-uniform scale', () => {
    const cases = [
      createRasterLayer({ id: 'layer-1', name: 'Identity', width: 3, height: 2 }),
      createRasterLayer({ id: 'layer-1', name: 'Offset scale', width: 6, height: 3, sourceSize: { w: 3, h: 2 }, offset: { x: 2, y: 1 } }),
      createRasterLayer({ id: 'layer-1', name: 'Rotate', width: 3, height: 2, offset: { x: 3, y: 3 }, rotation: Math.PI / 2 }),
    ];
    for (const layer of cases) {
      const alpha8 = new Uint8Array(12 * 12);
      const mapped = sourceToDocumentPoint(layer, { x: 1.5, y: 0.5 });
      alpha8[Math.floor(mapped.y) * 12 + Math.floor(mapped.x)] = 223;
      expect(regionalGaussianBlurCoverageAtSourcePixel(layer, request(alpha8, 12, 12), 1, 0)).toBe(223);
    }
  });

  it('keeps asymmetric top-down reviewed mask authority in parity with the shader texture coordinate', () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Top down', width: 2, height: 2 });
    const reviewed = request(Uint8Array.from([11, 22, 33, 44]), 2, 2);
    expect(regionalGaussianBlurMaskCoordinatesAtSourcePixel(layer, reviewed, 0, 0)).toEqual({ documentX: 0, documentY: 0, textureX: 0, textureY: 0 });
    expect(regionalGaussianBlurMaskCoordinatesAtSourcePixel(layer, reviewed, 0, 1)).toEqual({ documentX: 0, documentY: 1, textureX: 0, textureY: 1 });
    // CPU authority is top-down (11 then 33); shader converts only the GL
    // texel address, never the underlying selected source centre.
    expect(regionalGaussianBlurCoverageAtSourcePixel(layer, reviewed, 0, 0)).toBe(11);
    expect(regionalGaussianBlurCoverageAtSourcePixel(layer, reviewed, 0, 1)).toBe(33);
  });

  it('rejects full or over-budget reviewed footprint and requires an overlap before GPU work', () => {
    expect(validateRegionalGaussianBlurMask(request(Uint8Array.from([255, 255, 255, 255]), 2, 2))).toMatchObject({ ok: false, reason: expect.stringContaining('entire') });
    expect(validateRegionalGaussianBlurMask(request(Uint8Array.from([1, 1, 1, 0]), 2, 2))).toMatchObject({ ok: false, reason: expect.stringContaining('too much') });
    expect(validateRegionalGaussianBlurMask(request(Uint8Array.from([1, 0, 0, 0]), 2, 2))).toMatchObject({ ok: true, selectedPixels: 1 });
    const outside = createRasterLayer({ id: 'layer-1', name: 'Outside', width: 2, height: 2, offset: { x: 20, y: 20 } });
    expect(regionalGaussianBlurMaskOverlapsSource(outside, 2, 2, request(Uint8Array.from([1, 0, 0, 0]), 2, 2))).toBe(false);
  });

  it('uses allocation-free numeric stepping for a large no-overlap scan while preserving transformed overlap parity', () => {
    const transformed = createRasterLayer({
      id: 'layer-1', name: 'Transformed', width: 8, height: 3, sourceSize: { w: 4, h: 6 }, offset: { x: 3, y: 2 }, rotation: Math.PI / 3,
    });
    const alpha8 = new Uint8Array(24 * 24);
    const point = sourceToDocumentPoint(transformed, { x: 2.5, y: 4.5 });
    alpha8[Math.floor(point.y) * 24 + Math.floor(point.x)] = 1;
    expect(regionalGaussianBlurMaskOverlapsSource(transformed, 4, 6, request(alpha8, 24, 24))).toBe(true);

    const noOverlap = createRasterLayer({ id: 'layer-1', name: 'Large outside', width: 2048, height: 2048, offset: { x: 10_000, y: 10_000 } });
    const start = performance.now();
    expect(regionalGaussianBlurMaskOverlapsSource(noOverlap, 2048, 2048, request(Uint8Array.of(1), 1, 1))).toBe(false);
    expect(performance.now() - start).toBeLessThan(1_500);

    const helper = readFileSync(resolve(process.cwd(), 'src/ui/canvas/spatialRegionalGaussianBlur.ts'), 'utf8');
    const overlap = helper.slice(helper.indexOf('export function regionalGaussianBlurMaskOverlapsSource'), helper.indexOf('export function regionalGaussianBlurOutsideMaskBytesMatch'));
    expect(overlap).not.toContain('sourceToDocumentPoint');
    expect(overlap).not.toContain('regionalGaussianBlurCoverageAtSourcePixel');
  });

  it('proves zero coverage bytes exact while allowing partial alpha pixels to be GPU mixed', () => {
    const layer = createRasterLayer({ id: 'layer-1', name: 'Layer', width: 2, height: 1 });
    const original = pixels(2, 1, Uint8Array.from([10, 20, 30, 40, 50, 60, 70, 80]));
    const actual = pixels(2, 1, Uint8Array.from([10, 20, 30, 40, 90, 91, 92, 93]));
    expect(regionalGaussianBlurOutsideMaskBytesMatch(layer, original, actual, request(Uint8Array.from([0, 128]), 2, 1))).toBe(true);
    expect(regionalGaussianBlurOutsideMaskBytesMatch(layer, original, actual, request(Uint8Array.from([0, 0]), 2, 1))).toBe(false);
  });

  it('requires exact rollback proof after a post-upload fault', () => {
    const original = pixels(1, 1, Uint8Array.from([1, 2, 3, 4]));
    const expected = pixels(1, 1, Uint8Array.from([4, 3, 2, 1]));
    expect(() => commitSpatialRegionalGaussianBlurResourceTransaction({
      backupId: 'before', finalId: 'after', layerId: 'layer', original, expected,
      copyLayer: () => true, upload: () => undefined, readback: () => null,
      restoreLayer: () => true, disposeBackup: () => undefined, commit: () => undefined,
    })).toThrow(SpatialRegionalGaussianBlurIntegrityError);
  });

  it('keeps sigma 8, the 53-tap FIR, clamp edges, and premultiplied regional mix in the dedicated GPU path', () => {
    const executor = readFileSync(resolve(process.cwd(), 'src/engine/ops/executor.ts'), 'utf8');
    const shader = readFileSync(resolve(process.cwd(), 'src/engine/shaders/ops/regionalGaussianBlur.ts'), 'utf8');
    expect(executor).toContain('applyGaussianBlurDirect(source, source.width, source.height, 8, 8, true, true)');
    expect(executor).toContain("'gaussian-' + half.toString()");
    expect(shader).toContain('texelFetch(uMask, maskCoord, 0)');
    expect(shader).toContain('original.rgb * original.a');
    expect(shader).toContain('blurred.rgb * blurred.a');
    expect(shader).toContain('floor(documentPoint)');
    expect(shader).toContain('(1.0 - vUv.y) * uSourceSize.y');
    expect(shader).not.toContain('int(uDocumentSize.y) - 1 - maskCoord.y');
    const compositor = readFileSync(resolve(process.cwd(), 'src/engine/Compositor.ts'), 'utf8');
    const bridge = compositor.slice(compositor.indexOf('regionalGaussianBlurReviewedMask'), compositor.indexOf('readMaskPixelsSrgb'));
    expect(bridge).toContain('this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1)');
    expect(bridge).toContain('this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, unpackAlignment)');
    expect(bridge).toContain('documentWidth, documentHeight'); // odd widths such as 3x2 and 17x1 remain tightly packed
  });

  it('fences before work and mutation, rejects >8MP before the compositor blur allocation, and verifies outside bytes', () => {
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const action = source.slice(source.indexOf('const regionalGaussianBlurReviewedMask'), source.indexOf('const smoothFill'));
    expect(action.match(/snapshot\.lease\.assertActive\(\)/g)?.length).toBeGreaterThanOrEqual(3);
    expect(action.match(/spatialContentAwareFillMutationIsAllowed\(/g)?.length).toBeGreaterThanOrEqual(2);
    expect(action.indexOf('regionalGaussianBlurSourceFitsBound(currentLayer.sourceSize.w, currentLayer.sourceSize.h)')).toBeLessThan(action.indexOf('compositor.readLayerPixelsSrgb(currentLayer)'));
    expect(action.indexOf('regionalGaussianBlurSourceFitsBound(sourcePixels.width, sourcePixels.height)')).toBeLessThan(action.indexOf('compositor.regionalGaussianBlurReviewedMask'));
    expect(action).toContain('regionalGaussianBlurOutsideMaskBytesMatch');
    expect(action).toContain('validateRegionalGaussianBlurMask(snapshot)');
    expect(action).toContain('regionalGaussianBlurMaskOverlapsSource');
    expect(action).toContain('consumeApprovedMaskCapabilityV1(approved.capability');
    expect(action.indexOf('consumeApprovedMaskCapabilityV1(approved.capability')).toBeLessThan(action.indexOf('await deferHeavyWork(\'Regional Blur\''));
    expect(action).toContain("stdDev: 8");
    expect(action).toContain("'The approved Regional Blur mask is no longer current.'");
    expect(action).toContain('original: sourcePixels');
    expect(action).toContain('commitResult.witness = commitCompletedResourceCommand(');
    expect(action).toContain('isolation?.lease === snapshot.lease ? { isolationToken: isolation.token } : undefined');
    expect(action).toContain('commitWitness.revision !== snapshot.expectedDocumentRevision + 1');
    expect(action).toContain("canvasActionAppliedAtRevision('Regional Blur', revisionBefore, commitWitness.revision)");
    const contentAware = source.slice(source.indexOf('const contentAwareFillReviewedMask'), source.indexOf('const opaqueCoverReviewedMask'));
    const opaqueCover = source.slice(source.indexOf('const opaqueCoverReviewedMask'), source.indexOf('const regionalGaussianBlurReviewedMask'));
    for (const reviewedAction of [contentAware, opaqueCover, action]) {
      expect(reviewedAction).toMatch(/canvasAction(NoOp|Applied)\(/);
      expect(reviewedAction).not.toContain('return {');
      expect(reviewedAction).toContain('commitResult.witness = commitCompletedResourceCommand(');
      expect(reviewedAction).toContain('commitWitness.revision !== snapshot.expectedDocumentRevision + 1');
    }
    expect(contentAware).toContain('original: sourcePixels');
    expect(contentAware).toContain('readback: () => compositor.readLayerPixelsSrgb(currentLayer)');

    const transient = source.slice(source.indexOf('const withTransientImageDocument'), source.indexOf('const withRevertedDocumentState'));
    expect(transient).toContain('options: { isolateDocument?: boolean } = {}');
    expect(transient).toContain('acquireDocumentIsolation(openedDocument.id, {');
    expect(transient).toContain("mode: options.isolateDocument ? 'strict' : 'permissive'");
    expect(transient).not.toContain('nonIsolatedOwnedDocuments');
    expect(transient.indexOf('if (sourceState.automationDocumentIsolationActive)')).toBeLessThan(
      transient.indexOf('await openImageInDocumentTab('),
    );
    expect(transient.indexOf('sourceState.acquireDocumentTransition()')).toBeLessThan(
      transient.indexOf('captureDocumentSession()'),
    );
    expect(transient).toContain('!useEditorStore.getState().isolationOwnsDocument(isolationToken, active)');
    expect(transient).toContain('restoreDocumentSession(');
    expect(transient).toContain('releaseDocumentIsolation(isolationToken, ()');
    expect(transient.indexOf('tabOperationBusyRef.current = true')).toBeLessThan(
      transient.indexOf('acquireDocumentIsolation(openedDocument.id, {'),
    );
    expect(transient.indexOf('restoreDocumentSession(')).toBeLessThan(
      transient.indexOf('disposeDocumentSession(live!)'),
    );
    expect(transient).toContain('liveIsForeignOnLeaseTab');
    expect(transient).toContain('Never overwrite a same-tab document');
    expect(transient).toContain('syncLiveDocumentTab(tabId)');
    expect(transient).not.toContain('lastKnownOwnedSession');
    expect(transient).not.toContain('nonIsolatedOwnedDocuments');
    expect(transient).toContain('sourcePublished');
    expect(transient.indexOf('sourcePublished =')).toBeLessThan(
      transient.indexOf('disposeDocumentSession(live!)'),
    );
    expect(transient.indexOf('releaseDocumentIsolation(isolationToken, ()')).toBeLessThan(
      transient.indexOf('disposeDocumentSession(live!)'),
    );
    expect(transient.indexOf('setHubOpen(sourceDocumentId ? sourceHubOpen : true)')).toBeLessThan(
      transient.indexOf('releaseDocumentIsolation(isolationToken, ()'),
    );
    expect(transient).toContain('automationDocumentIsolationActive: useEditorStore.getState().automationDocumentIsolationActive');
    expect(transient).toContain('cleanupErrors.push(error)');
    expect(transient).toContain('Transient automation cleanup was incomplete.');
  });
});
