import { describe, expect, it, vi } from 'vitest';
import { createRasterLayer } from '@/model/Layer';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativeCorrectionResourceOwnerV1, type CreativeCorrectionResourcePortsV1 } from './creativeCorrectionResources';

function fixture() {
  const layer = createRasterLayer({ id: 'correction', name: 'Correction', width: 2, height: 2 });
  layer.hasMask = true; layer.maskEnabled = true; layer.maskLinked = true;
  const approvedAlpha8 = new Uint8Array([0, 64, 128, 255]);
  const resources = new Map<string, { pixels: number[]; mask: Uint8Array | null; version: number }>();
  resources.set('base', { pixels: [0.013579, 0.49999, 0.812345, 1], mask: null, version: 1 });
  let version = 1;
  let sourceCurrent = true;
  let fault: string | null = null;
  let disposalFailures = 0;
  const fail = (at: string) => { if (fault === at) { fault = null; throw new Error(at); } };
  const bridge = {
    copyLayerChecked: vi.fn((source: string, target: string) => {
      resources.set(target, { pixels: [...resources.get(source)!.pixels], mask: null, version: ++version });
      fail('copy'); return true;
    }),
    createMask: vi.fn(() => { resources.get('correction')!.mask = new Uint8Array(4); fail('create'); }),
    uploadMask: vi.fn((_id: string, _w: number, _h: number, data: Float32Array) => {
      resources.get('correction')!.mask = Uint8Array.from(data, value => Math.round(value * 255)); fail('upload');
    }),
    readMaskPixels: vi.fn(() => {
      fail('read');
      const mask = resources.get('correction')!.mask!;
      const data = new Uint8Array(16);
      [2, 3, 0, 1].forEach((index, dest) => { data[dest * 4] = mask[index]!; data[dest * 4 + 3] = 255; });
      if (fault === 'wrong-mask') { fault = null; data[0] = 1; }
      return { width: 2, height: 2, data };
    }),
    disposeLayer: vi.fn((id: string) => {
      if (disposalFailures > 0) { disposalFailures--; resources.get(id)!.mask = null; throw new Error('partial-disposal'); }
      resources.delete(id);
    }),
  };
  let liveBridge: CreativeCorrectionResourcePortsV1['getBridge'] extends () => infer T ? T : never = bridge;
  const witnessMap = new WeakMap<object, number>();
  const ports: CreativeCorrectionResourcePortsV1 = {
    getBridge: () => liveBridge,
    sourceResourcesAreCurrent: () => sourceCurrent,
    resourceAbsent: id => !resources.has(id),
    captureCorrectionWitness: () => { const token = {}; witnessMap.set(token, resources.get('correction')!.version); return token; },
    correctionWitnessIsCurrent: token => witnessMap.get(token) === resources.get('correction')?.version && resources.get('correction')?.mask !== null,
    onRecovery: vi.fn(),
  };
  const input = { sourceLayerId: 'base', correctionLayer: layer, region: { approvedAlpha8, resourceGeneration: 1,
    binding: { acceptanceId: 'region', referenceCandidateId: 'reference', source: { documentId: 'doc', revision: 0, generation: 1, resourceGeneration: 1, snapshotId: 'snapshot' }, width: 2, height: 2, maskDigest: reviewedSelectionAlpha8DigestV1(2, 2, approvedAlpha8)!, sourceGridMapping: 'identity-v1' as const } } };
  return { input, ports, bridge, resources,
    owner: () => createCreativeCorrectionResourceOwnerV1(input, ports)!,
    fault: (value: string) => { fault = value; },
    disposalFailures: (value: number) => { disposalFailures = value; },
    staleSource: () => { sourceCurrent = false; },
    replaceBridge: () => { liveBridge = { ...bridge }; },
  };
}

describe('creative correction resource owner', () => {
  it('copies native source values and approved asymmetric mask, with defensive replay bytes', () => {
    const f = fixture(); const owner = f.owner();
    f.input.region.approvedAlpha8.fill(0);
    expect(owner.retainedMemoryBytes).toBe(4);
    expect(owner.prepare()).toBe(true);
    expect(f.resources.get('correction')!.pixels).toEqual(f.resources.get('base')!.pixels);
    expect(f.resources.get('correction')!.mask).toEqual(new Uint8Array([128, 255, 0, 64]));
    expect(owner.verifyInstalled()).toBe(true);
    owner.undo(); expect(f.resources.has('correction')).toBe(false);
    owner.redo(); expect(owner.verifyInstalled()).toBe(true);
    expect(f.resources.get('correction')!.mask).toEqual(new Uint8Array([128, 255, 0, 64]));
    expect(f.resources.get('base')).toEqual({ pixels: [0.013579, 0.49999, 0.812345, 1], mask: null, version: 1 });
  });

  it.each(['copy', 'create', 'upload', 'read', 'wrong-mask'])('cleans an initial %s failure before any publication', fault => {
    const f = fixture(); const owner = f.owner(); f.fault(fault);
    expect(owner.prepare()).toBe(false); expect(f.resources.has('correction')).toBe(false);
    expect(owner.isBlocked()).toBe(false); expect(f.ports.onRecovery).not.toHaveBeenCalled();
  });

  it.each(['copy', 'create', 'upload', 'read', 'wrong-mask'])('compensates a Redo %s failure and leaves redo retry possible', fault => {
    const f = fixture(); const owner = f.owner(); expect(owner.prepare()).toBe(true); owner.undo(); f.fault(fault);
    expect(() => owner.redo()).toThrow(); expect(f.resources.has('correction')).toBe(false);
    expect(owner.isBlocked()).toBe(false); owner.redo(); expect(owner.verifyInstalled()).toBe(true);
  });

  it('reconstructs a partially disposed correction before throwing Undo failure', () => {
    const f = fixture(); const owner = f.owner(); expect(owner.prepare()).toBe(true); f.disposalFailures(1);
    expect(() => owner.undo()).toThrow(); expect(owner.verifyInstalled()).toBe(true);
    expect(f.resources.get('correction')!.mask).toEqual(new Uint8Array([128, 255, 0, 64]));
    expect(owner.isBlocked()).toBe(false); owner.undo(); expect(f.resources.has('correction')).toBe(false);
  });

  it('blocks all replay after unproven cleanup rather than claiming rollback', () => {
    const f = fixture(); const owner = f.owner(); expect(owner.prepare()).toBe(true); f.disposalFailures(2);
    expect(() => owner.undo()).toThrow(); expect(owner.isBlocked()).toBe(true);
    const copies = f.bridge.copyLayerChecked.mock.calls.length;
    expect(() => owner.redo()).toThrow(); expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(copies);
    expect(f.ports.onRecovery).toHaveBeenCalledWith(expect.objectContaining({ phase: 'undo', reason: 'cleanup-unproven', resourceState: 'unknown' }));
  });

  it('will not adopt a colliding resource or delete it on preparation refusal', () => {
    const f = fixture(); f.resources.set('correction', { pixels: [9], mask: null, version: 7 });
    expect(f.owner().prepare()).toBe(false); expect(f.bridge.disposeLayer).not.toHaveBeenCalled();
    expect(f.resources.get('correction')!.pixels).toEqual([9]);
  });

  it('blocks foreign renderer replay and never writes to its bridge', () => {
    const f = fixture(); const owner = f.owner(); expect(owner.prepare()).toBe(true); owner.undo(); f.replaceBridge();
    expect(() => owner.redo()).toThrow(); expect(owner.isBlocked()).toBe(true);
    expect(f.bridge.copyLayerChecked).toHaveBeenCalledTimes(1);
  });

  it('rejects source mutation even when IDs still match', () => {
    const f = fixture(); const owner = f.owner(); expect(owner.prepare()).toBe(true); f.staleSource();
    expect(() => owner.undo()).toThrow(); expect(f.bridge.disposeLayer).not.toHaveBeenCalled();
    expect(owner.isBlocked()).toBe(true);
  });

  it('retirement releases retained bytes once without freeing the live correction', () => {
    const f = fixture(); const owner = f.owner(); expect(owner.prepare()).toBe(true);
    owner.disposeRetainedData(); owner.disposeRetainedData();
    expect(f.bridge.disposeLayer).not.toHaveBeenCalled(); expect(f.resources.has('correction')).toBe(true);
    expect(() => owner.undo()).toThrow();
  });

  it('rejects a digest or dimension mismatch before making a resource call', () => {
    const f = fixture();
    expect(createCreativeCorrectionResourceOwnerV1({ ...f.input, region: { ...f.input.region, binding: { ...f.input.region.binding, maskDigest: 'wrong' } } }, f.ports)).toBeNull();
    expect(createCreativeCorrectionResourceOwnerV1({ ...f.input, region: { ...f.input.region, binding: { ...f.input.region.binding, width: 1 } } }, f.ports)).toBeNull();
    expect(f.bridge.copyLayerChecked).not.toHaveBeenCalled();
  });
});
