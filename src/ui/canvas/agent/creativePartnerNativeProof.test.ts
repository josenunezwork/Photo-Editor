import { describe, expect, it } from 'vitest';
import type { Compositor } from '@/engine/Compositor';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import type { CreativeAssignmentCompiledV1 } from '@/lib/automation/agent/creativePartner/assignmentPorts';
import type { CreativeAssignmentDraftV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { canonicalStableJson } from '@/lib/automation/core';
import { creativePartnerEditCoverageV1, creativePartnerMaskedFramesMatchV1, creativePartnerMaskedSampleBoundV1,
  creativePartnerProtectedFramesMatchV1, creativePartnerProtectionBindingsMatchV1, proveCreativePartnerNativeGraphV1 } from './creativePartnerNativeProof';

function fixture() {
  const source = createDocument({ id: 'document-1', name: 'Proof', width: 2, height: 2,
    layers: [createRasterLayer({ id: 'base', name: 'Base', width: 2, height: 2 })], activeLayerId: 'base' });
  const carrier = { ...structuredClone(source.layers[0]!), id: 'region-layer', hasMask: true, maskEnabled: true, maskLinked: true };
  const document = { ...source, layers: [...source.layers, carrier] };
  const alpha8 = new Uint8Array([0, 255, 128, 0]);
  const region = { ...creativeAssignmentRegionFixtureV1(), width: 2, height: 2,
    source: { ...creativeAssignmentRegionFixtureV1().source, width: 2, height: 2 }, maskDigest: reviewedSelectionAlpha8DigestV1(2, 2, alpha8)! };
  const snapshot = (values: number[]): RawTextureSnapshot => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 2, height: 2,
    storage: 'rgba8', data: Uint8Array.from(values.flatMap(v => [v, v, v, 255])) });
  // Native lower-left rows: the canonical alpha8 is upper-left.
  const candidate = snapshot([150, 100, 100, 200]); const outside = snapshot([100, 100, 100, 100]); const inside = snapshot([200, 200, 200, 200]);
  const renderer = { deepColorReadbackSupported: () => false, invalidate: () => undefined,
    captureCreativeNativeSnapshot: (d: typeof document) => d.layers.length === 2 ? candidate : d.layers[0]!.id === 'base' ? outside : inside } as unknown as Compositor;
  const compiled: CreativeAssignmentCompiledV1 = { code: 'compiled', strategy: 'raster-carrier-v1', proofStages: [], document, resourcePlan: [{ kind: 'copy-region', sourceLayerId: 'base', targetLayerId: 'region-layer', regionId: region.regionId }],
    affectedEffectIds: [], affectedLayerIds: ['base', 'region-layer'], nativeNodeCount: 0, proofRequirements: ['whole-photo-exact', 'preserve-complement'] };
  const draft: CreativeAssignmentDraftV1 = { assignmentId: 'assignment', branchId: 'candidate', parentBranchId: 'parent', intentRevision: 1,
    sourceDigest: 'a'.repeat(64), graphDigest: 'b'.repeat(64), graph: { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [region], protection: null } };
  return { candidate, draft, input: { renderer, sourceDocument: source, compiled, draft, mask: { region, alpha8 }, reference: outside, isCurrent: () => true } };
}

describe('Creative Partner exhaustive native proof adapter', () => {
  it('refuses an unqualified strategy or resource descriptor before granting proof', async () => {
    const f = fixture();
    expect(await proveCreativePartnerNativeGraphV1({ ...f.input, compiled: { ...f.input.compiled, strategy: 'masked-adjustment-v1' } })).toBeNull();
    expect(await proveCreativePartnerNativeGraphV1({ ...f.input, compiled: { ...f.input.compiled, resourcePlan: [{ kind: 'mask-only', targetLayerId: 'region-layer', regionId: f.input.mask.region.regionId }] } })).toBeNull();
  });
  it('checks every native sample with canonical mask orientation', async () => {
    const f = fixture(); const proof = await proveCreativePartnerNativeGraphV1(f.input);
    expect(proof?.kinds).toEqual(['whole-photo-exact', 'preserve-complement']); expect(proof?.nativeDigest).toMatch(/^[a-f0-9]{64}$/);
  });
  it('rejects one protected channel mismatch that whole-image averages could hide', async () => {
    const f = fixture(); f.candidate.data[4] = 101;
    expect(await proveCreativePartnerNativeGraphV1(f.input)).toBeNull();
  });
  it('rejects unavailable channels and translucent native output', async () => {
    const f = fixture(); f.candidate.data[3] = 254;
    expect(await proveCreativePartnerNativeGraphV1(f.input)).toBeNull();
  });
  it('abandons a hash finishing after its frame or renderer is revoked', async () => {
    const f = fixture(); let current = true;
    const pending = proveCreativePartnerNativeGraphV1({ ...f.input, isCurrent: () => current }); current = false;
    expect(await pending).toBeNull();
  });
  it('does not turn a protected reference into an ordinary regional comparison', async () => {
    const f = fixture(); const graph = { ...f.draft.graph, protection: { regionId: f.input.mask.region.regionId,
      referenceBranchId: 'frozen', referenceFrameId: 'frozen-frame', referenceGraphDigest: 'c'.repeat(64) } };
    expect(await proveCreativePartnerNativeGraphV1({ ...f.input, draft: { ...f.draft, graph } })).toBeNull();
  });
});


describe('Creative Partner masked native arithmetic', () => {
  const frame = (value: number): RawTextureSnapshot => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 1, height: 1,
    storage: 'rgba16f-float32', data: new Float32Array([value, value, value, 1]) });
  it.each([[-65504, 64992, 128], [-4, 3.96875, 128], [2 ** -24, 0, 128], [1.9990234375, 2, 128], [65504, 65504, 128]])(
    'bounds destination quantization without accepting material corruption (%s,%s,%s)', (outside, inside, mask) => {
      const expected = outside * (1 - mask / 255) + inside * mask / 255;
      const bound = creativePartnerMaskedSampleBoundV1(outside, inside, mask, 'rgba16f-float32');
      expect(Number.isFinite(bound)).toBe(true);
      expect(creativePartnerMaskedFramesMatchV1(frame(outside), frame(inside), frame(expected), new Uint8Array([mask]))).toBe(true);
      expect(creativePartnerMaskedFramesMatchV1(frame(outside), frame(inside), frame(expected + Math.max(bound * 4, 0.01)), new Uint8Array([mask]))).toBe(false);
    });
  it('keeps cancellation bounds tied to the destination and endpoints exact', () => {
    expect(creativePartnerMaskedSampleBoundV1(-65504, 64992, 128, 'rgba16f-float32')).toBeLessThan(0.1);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(-2), new Uint8Array([0]))).toBe(true);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(-1.999), new Uint8Array([0]))).toBe(false);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(4), new Uint8Array([255]))).toBe(true);
    expect(creativePartnerMaskedFramesMatchV1(frame(-2), frame(4), frame(4.001), new Uint8Array([255]))).toBe(false);
  });
  it.each([NaN, Infinity, -Infinity, 65505])('refuses non-native output %s', value => {
    expect(creativePartnerMaskedFramesMatchV1(frame(0), frame(1), frame(value), new Uint8Array([128]))).toBe(false);
  });
});

describe('Creative Partner frozen protection semantics', () => {
  const binding = { regionId: 'region', referenceBranchId: 'branch-4', referenceFrameId: 'cp-kept-frame-1', referenceGraphDigest: 'd'.repeat(64) };
  // The canonical draft sorts its keys; the live binding is built in semantic order.
  const canonical = JSON.parse(canonicalStableJson(binding, { maxDepth: 8, maxNodes: 64, maxStringCodeUnits: 4096, maxUtf8Bytes: 8192 })) as typeof binding;

  it('matches the same frozen reference whatever order its keys were serialized in', () => {
    expect(Object.keys(canonical)).not.toEqual(Object.keys(binding));
    expect(JSON.stringify(canonical)).not.toEqual(JSON.stringify(binding));
    expect(creativePartnerProtectionBindingsMatchV1(binding, canonical)).toBe(true);
    expect(creativePartnerProtectionBindingsMatchV1(null, null)).toBe(true);
  });
  it.each(['regionId', 'referenceBranchId', 'referenceFrameId', 'referenceGraphDigest'] as const)('refuses a binding naming another %s', field => {
    expect(creativePartnerProtectionBindingsMatchV1(binding, { ...canonical, [field]: 'other-value' })).toBe(false);
    expect(creativePartnerProtectionBindingsMatchV1(binding, null)).toBe(false);
    expect(creativePartnerProtectionBindingsMatchV1(null, canonical)).toBe(false);
  });

  const frame = (value: number): RawTextureSnapshot => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 1, height: 1,
    storage: 'rgba8', data: Uint8Array.from([value, value, value, 255]) });
  it('reads protected coverage p as edit coverage 255 - p exactly once', () => {
    expect(creativePartnerEditCoverageV1(255)).toBe(0);
    expect(creativePartnerEditCoverageV1(0)).toBe(255);
    expect(creativePartnerEditCoverageV1(170)).toBe(85);
    for (const invalid of [-1, 256, 0.5, NaN]) expect(Number.isNaN(creativePartnerEditCoverageV1(invalid))).toBe(true);
  });
  it('holds the frozen reference exactly where edit coverage is zero', () => {
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(200), new Uint8Array([255]))).toBe(true);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(199), new Uint8Array([255]))).toBe(false);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(40), new Uint8Array([255]))).toBe(false);
  });
  it('preserves the edited stack exactly where the area is unprotected', () => {
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(40), new Uint8Array([0]))).toBe(true);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(41), new Uint8Array([0]))).toBe(false);
  });
  it('blends feathered protection toward the reference as coverage rises', () => {
    // Protected coverage p = 32 leaves edit coverage 223: reference * (1 - 223/255) + edited * 223/255.
    const expected = Math.round(200 * (32 / 255) + 40 * (223 / 255));
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(expected), new Uint8Array([32]))).toBe(true);
    // Reading p as the edit's coverage over the reference, rather than 255 - p, is a different appearance.
    expect(creativePartnerMaskedFramesMatchV1(frame(200), frame(40), frame(expected), new Uint8Array([32]))).toBe(false);
    // Exchanging the frozen reference for the edited stack is likewise a different appearance.
    expect(creativePartnerProtectedFramesMatchV1(frame(200), frame(40), frame(expected), new Uint8Array([32]))).toBe(false);
    expect(creativePartnerProtectedFramesMatchV1(frame(40), frame(200), frame(expected + 8), new Uint8Array([32]))).toBe(false);
  });
});
