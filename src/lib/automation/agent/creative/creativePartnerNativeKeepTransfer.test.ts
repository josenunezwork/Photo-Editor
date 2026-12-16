import { describe, expect, it, vi } from 'vitest';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import { createRasterLayer } from '@/model/Layer';
import { creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativePartnerFrozenReferenceResourceOwnerV1 } from './creativePartnerNativeResources';

function harness(ownership?: 'transfer') {
  const fixture = creativeAssignmentRegionFixtureV1();
  const alpha8 = Uint8Array.from({ length: 45 }, (_, i) => [0, 255, 32, 170, 0, 85, 255][i % 7]!);
  const region = { ...fixture, maskDigest: reviewedSelectionAlpha8DigestV1(9, 5, alpha8)! };
  const layer = createRasterLayer({ id: 'mask-only', name: 'Area', width: 9, height: 5, effects: [] }); layer.hasMask = true;
  const reference: RawTextureSnapshot = { version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 9, height: 5, storage: 'rgba8',
    data: Uint8Array.from({ length: 180 }, (_, index) => index % 4 === 3 ? 255 : index % 231) };
  let present = false; let generation = 0; let uploaded: Float32Array | null = null;
  const restored: RawTextureSnapshot[] = [];
  const renderer = { resources: { isLayerResourcePaged: () => false },
    captureLayerHistoryResourceProof: () => { const seen = generation; return () => present && seen === generation; },
    layerResourceAbsent: () => !present, deepColorReadbackSupported: () => false,
    restoreLayerResourceSnapshotChecked: (snapshot: LayerResourceSnapshot) => { present = true; generation++; restored.push(snapshot.source); },
    captureLayerResourceWitness: () => ({}), layerResourceWitnessMatches: () => present } as unknown as Compositor;
  const bridge = { createMask: vi.fn(() => { present = true; generation++; }),
    uploadMask: vi.fn((_id: string, _w: number, _h: number, data: Float32Array) => { uploaded = data.slice(); generation++; }),
    readMaskPixels: () => ({ width: 9, height: 5, data: Uint8Array.from({ length: 180 }, (_, i) => i % 4 === 3 ? 255 : Math.round(uploaded![(4 - Math.floor(i / 36)) * 9 + Math.floor(i / 4) % 9]! * 255)) }),
    disposeLayer: vi.fn(() => { present = false; uploaded = null; generation++; }) } as unknown as LayerResourceBridge;
  const owner = createCreativePartnerFrozenReferenceResourceOwnerV1({ layer, mask: { region, alpha8 }, renderer, bridge, sourceIsCurrent: () => true,
    bridgeIsCurrent: () => true, onRecovery: () => {}, reference, ...(ownership ? { referenceOwnership: ownership } : {}) })!;
  return { owner, reference, restored };
}

describe('frozen-reference owner reference ownership', () => {
  it('copies the reference by default: a later write to the caller snapshot does not reach the restored bytes', () => {
    const h = harness(); const expected = structuredClone(h.reference);
    expect(h.owner).not.toBeNull(); h.reference.data.fill(0);
    expect(h.owner.prepare()).toBe(true); expect(h.restored[0]).toEqual(expected); expect(h.restored[0]).not.toBe(h.reference);
  });
  it('keeps the very same snapshot object, with no structuredClone of it, when the caller transfers it', () => {
    const spy = vi.spyOn(globalThis, 'structuredClone');
    const h = harness('transfer');
    const copiedReference = spy.mock.calls.filter(([value]) => (value as { data?: unknown } | null)?.data === h.reference.data).length;
    spy.mockRestore();
    expect(copiedReference).toBe(0);
    expect(h.owner.retainedMemoryBytes).toBe(225);
    expect(h.owner.prepare()).toBe(true);
    expect(h.restored[0]).toBe(h.reference);
    expect(h.owner.verifyInstalled()).toBe(true);
  });
});
