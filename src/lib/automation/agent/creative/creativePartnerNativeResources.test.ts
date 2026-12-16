import { describe, expect, it, vi } from 'vitest';
import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import type { Compositor } from '@/engine/Compositor';
import type { LayerResourceBridge } from '@/state/editorStore';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { reviewedSelectionAlpha8DigestV1 } from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';
import { createCreativePartnerFrozenReferenceResourceOwnerV1, createCreativePartnerAdjustmentMaskResourceOwnerV1, createCreativePartnerNativeResourceRegistryV1 } from './creativePartnerNativeResources';
import type { CreativePartnerResourceOwnerV1 } from './creativePartnerNativePorts';

function resource(bytes = 16) {
  let installed = false; let blocked = false; let retired = false;
  const faults = { prepare: false, redo: false, undo: false, unknown: false };
  const owner: CreativePartnerResourceOwnerV1 = {
    retainedMemoryBytes: bytes,
    prepare: vi.fn(() => { if (faults.prepare || installed || retired) return false; installed = true; return true; }),
    verifyInstalled: () => installed && !blocked && !retired && !faults.unknown,
    rollbackUnpublished: () => { installed = false; return true; },
    undo: vi.fn(() => { if (faults.undo || !installed || retired) throw new Error('undo'); installed = false; }),
    redo: vi.fn(() => { if (faults.redo || installed || retired) throw new Error('redo'); installed = true; }),
    disposeRetainedData: vi.fn(() => { retired = true; }), isBlocked: () => blocked,
  };
  return { owner, faults, absent: () => !installed && !faults.unknown, installed: () => installed, block: () => { blocked = true; } };
}
describe('Creative Partner private history resource leases', () => {
  it('rejects forged/foreign/duplicate handles and registers only absent resources', () => {
    const r = createCreativePartnerNativeResourceRegistryV1(vi.fn()); const other = createCreativePartnerNativeResourceRegistryV1(vi.fn());
    const a = resource(); const h = r.register(a.owner, a.absent)!;
    expect(r.register(a.owner, a.absent)).toBeNull();
    expect(r.transition([], [{ ...h }])).toBeNull(); expect(other.transition([], [h])).toBeNull(); expect(r.transition([], [h, h])).toBeNull();
    a.owner.prepare(); expect(r.register(a.owner, a.absent)).toBeNull(); r.release(h);
    expect(r.transition([], [h])).toBeNull();
  });
  it('retains old mask bytes across earlier command eviction and atomically replays replacement', () => {
    const r = createCreativePartnerNativeResourceRegistryV1(vi.fn()); const a = resource(16); const b = resource(32);
    const ha = r.register(a.owner, a.absent)!; const hb = r.register(b.owner, b.absent)!;
    const first = r.transition([], [ha])!; expect(first.prepare()).toBe(true);
    const second = r.transition([ha], [hb])!; expect(second.retainedMemoryBytes).toBe(48); expect(second.prepare()).toBe(true);
    r.release(ha); r.release(hb); first.disposeRetainedData();
    expect(a.owner.disposeRetainedData).not.toHaveBeenCalled();
    second.undo(); expect(a.installed()).toBe(true); expect(b.installed()).toBe(false);
    second.redo(); expect(a.installed()).toBe(false); expect(b.installed()).toBe(true);
    second.disposeRetainedData(); second.disposeRetainedData();
    expect(a.owner.disposeRetainedData).toHaveBeenCalledTimes(1); expect(b.owner.disposeRetainedData).toHaveBeenCalledTimes(1);
  });
  it('shares unchanged resources without copies and supports complete region removal', () => {
    const r = createCreativePartnerNativeResourceRegistryV1(vi.fn()); const a = resource(); const h = r.register(a.owner, a.absent)!;
    const first = r.transition([], [h])!; expect(first.prepare()).toBe(true);
    const unchanged = r.transition([h], [h])!; expect(unchanged.prepare()).toBe(true); unchanged.undo(); unchanged.redo();
    expect(a.owner.prepare).toHaveBeenCalledTimes(1); expect(a.owner.undo).not.toHaveBeenCalled();
    const removal = r.transition([h], [])!; expect(removal.prepare()).toBe(true); expect(a.installed()).toBe(false);
    removal.undo(); expect(a.installed()).toBe(true); removal.redo(); expect(a.installed()).toBe(false);
    removal.disposeRetainedData(); unchanged.disposeRetainedData(); first.disposeRetainedData(); r.release(h);
  });
  it('rolls partial prepare back to the exact before set without quarantining a compensated failure', () => {
    const recovery = vi.fn(); const r = createCreativePartnerNativeResourceRegistryV1(recovery);
    const a = resource(); const b = resource(); const c = resource(); c.faults.prepare = true;
    const ha = r.register(a.owner, a.absent)!; const hb = r.register(b.owner, b.absent)!; const hc = r.register(c.owner, c.absent)!;
    const first = r.transition([], [ha])!; first.prepare();
    const replacement = r.transition([ha], [hb, hc])!; expect(replacement.prepare()).toBe(false);
    expect(a.installed()).toBe(true); expect(b.installed()).toBe(false); expect(c.installed()).toBe(false);
    expect(replacement.rollbackUnpublished()).toBe(true); expect(recovery).not.toHaveBeenCalled();
  });
  it('compensates a partial native Undo and keeps the current after resources installed', () => {
    const recovery = vi.fn(); const r = createCreativePartnerNativeResourceRegistryV1(recovery);
    const a = resource(); const b = resource(); const ha = r.register(a.owner, a.absent)!; const hb = r.register(b.owner, b.absent)!;
    r.transition([], [ha])!.prepare(); const replacement = r.transition([ha], [hb])!; replacement.prepare();
    a.faults.redo = true; expect(() => replacement.undo()).toThrow('compensated-or-blocked');
    expect(replacement.verifyInstalled()).toBe(true); expect(b.installed()).toBe(true); expect(a.installed()).toBe(false);
    expect(recovery).not.toHaveBeenCalled();
  });
  it('quarantines failed compensation and never treats unknown native residency as absence', () => {
    const recovery = vi.fn(); const r = createCreativePartnerNativeResourceRegistryV1(recovery);
    const a = resource(); const b = resource(); const ha = r.register(a.owner, a.absent)!; const hb = r.register(b.owner, b.absent)!;
    r.transition([], [ha])!.prepare(); const replacement = r.transition([ha], [hb])!;
    b.faults.prepare = true; a.faults.redo = true;
    expect(replacement.prepare()).toBe(false); expect(replacement.isBlocked()).toBe(true); expect(recovery).toHaveBeenCalledTimes(1);
    expect(replacement.rollbackUnpublished()).toBe(false); expect(r.register(resource().owner, () => true)).toBeNull();
  });
  it('defers lease retirement until reentrant cancellation has compensated native allocation', () => {
    const recovery = vi.fn(); const r = createCreativePartnerNativeResourceRegistryV1(recovery); const a = resource();
    const h = r.register(a.owner, a.absent)!; const transition = r.transition([], [h])!;
    const prepare = a.owner.prepare;
    vi.spyOn(a.owner, 'prepare').mockImplementation(() => { transition.disposeRetainedData(); return prepare(); });
    expect(transition.prepare()).toBe(false); expect(a.installed()).toBe(false);
    expect(a.owner.disposeRetainedData).not.toHaveBeenCalled(); expect(recovery).not.toHaveBeenCalled();
    r.release(h); expect(a.owner.disposeRetainedData).toHaveBeenCalledTimes(1);
  });

  it('transitions asynchronously through prepareAsync and compensates prior resources on failure', async () => {
    const recovery = vi.fn(); const r = createCreativePartnerNativeResourceRegistryV1(recovery);
    const a = resource(); const b = resource(); const c = resource(); c.faults.prepare = true;
    b.owner.prepareAsync = vi.fn(async () => { await Promise.resolve(); return b.owner.prepare(); });
    c.owner.prepareAsync = vi.fn(async () => { await Promise.resolve(); return c.owner.prepare(); });
    const ha = r.register(a.owner, a.absent)!; const hb = r.register(b.owner, b.absent)!; const hc = r.register(c.owner, c.absent)!;
    const first = r.transition([], [ha])!; expect(first.prepare()).toBe(true);

    const okTransition = r.transition([ha], [hb])!;
    expect(await okTransition.prepareAsync!()).toBe(true);
    expect(a.installed()).toBe(false); expect(b.installed()).toBe(true);
    expect(okTransition.verifyInstalled()).toBe(true);

    const failedTransition = r.transition([hb], [hc])!;
    expect(await failedTransition.prepareAsync!()).toBe(false);
    expect(b.installed()).toBe(true); expect(c.installed()).toBe(false);
    expect(failedTransition.rollbackUnpublished()).toBe(true);
    expect(recovery).not.toHaveBeenCalled();
  });

});


function maskHarness(reference?: RawTextureSnapshot, retainAcrossPaging = false) {
  const fixture = creativeAssignmentRegionFixtureV1();
  const alpha8 = Uint8Array.from({ length: 45 }, (_, i) => [0, 255, 32, 170, 0, 85, 255][i % 7]!);
  const region = { ...fixture, maskDigest: reviewedSelectionAlpha8DigestV1(9, 5, alpha8)! };
  const layer = (reference ? createRasterLayer : createAdjustmentLayer)({ id: 'mask-only', name: 'Area', width: 9, height: 5, effects: [] }); layer.hasMask = true;
  let present = false; let generation = 0; let uploaded: Float32Array | null = null; let asyncAlpha8: Uint8Array | null = null;
  let current = true; const faults = { create: false, corrupt: false, disposal: false, restore: false, asyncReject: false };
  const restored: RawTextureSnapshot[] = [];
  const witnesses = new WeakMap<object, number>(); const recovery = vi.fn();
  const renderer = { resources: { isLayerResourcePaged: () => false },
    captureLayerHistoryResourceProof: () => { const seen = generation; return () => present && seen === generation; },
    layerResourceAbsent: () => !present, deepColorReadbackSupported: () => false,
    restoreLayerResourceSnapshotChecked: (snapshot: LayerResourceSnapshot) => { present = true; generation++; if (faults.restore) throw new Error('restore-failed'); restored.push(structuredClone(snapshot.source)); },
    captureLayerResourceWitness: () => { const witness = {}; witnesses.set(witness, generation); return witness; },
    layerResourceWitnessMatches: (witness: object) => present && witnesses.get(witness) === generation,
  } as unknown as Compositor;
  const bridge = {
    createMask: vi.fn(() => { present = true; generation++; if (faults.create) throw new Error('partial-create'); }),
    uploadMask: vi.fn((_id: string, _width: number, _height: number, data: Float32Array) => { uploaded = data.slice(); generation++; }),
    installLayerMaskCheckedAsync: vi.fn(async (_layer: unknown, width: number, height: number, bytes: Uint8Array, options?: { signal?: AbortSignal }) => {
      await Promise.resolve();
      if (faults.create) { present = true; generation++; throw new Error('async-partial-create'); }
      if (faults.asyncReject || faults.corrupt || options?.signal?.aborted) { present = false; return false; }
      present = true; generation++; asyncAlpha8 = bytes.slice();
      uploaded = Float32Array.from({ length: width * height }, (_, i) => bytes[(height - 1 - Math.floor(i / width)) * width + (i % width)]! / 255);
      return true;
    }),
    readMaskPixels: () => ({ width: 9, height: 5, data: Uint8Array.from({ length: 180 }, (_, i) => i % 4 === 3 ? 255 : faults.corrupt ? 0 : Math.round(uploaded![(4 - Math.floor(i / 36)) * 9 + Math.floor(i / 4) % 9]! * 255)) }),
    disposeLayer: vi.fn(() => { if (faults.disposal) throw new Error('disposal'); present = false; uploaded = null; asyncAlpha8 = null; generation++; }),
  } as unknown as LayerResourceBridge;
  const input = { layer, mask: { region, alpha8 }, renderer, bridge, sourceIsCurrent: () => current, bridgeIsCurrent: () => current, onRecovery: recovery, retainAcrossPaging };
  const owner = (reference ? createCreativePartnerFrozenReferenceResourceOwnerV1({ ...input, reference }) : createCreativePartnerAdjustmentMaskResourceOwnerV1(input))!;
  return { owner, alpha8, bridge, faults, rebuild: () => { generation++; }, recovery, restored, present: () => present, changeSource: () => { current = false; }, uploaded: () => uploaded?.slice(), asyncUploaded: () => asyncAlpha8?.slice() };
}
describe('Creative Partner mask-only native adjustment owner', () => {
  it('copies exact canonical masks, owns the dummy source, and restores both through native history', () => {
    const h = maskHarness(); expect(h.owner).not.toBeNull(); expect(h.owner.retainedMemoryBytes).toBe(45);
    const original = h.alpha8.slice(); h.alpha8.fill(255);
    expect(h.owner.prepare()).toBe(true); expect(h.owner.verifyInstalled()).toBe(true);
    const upload = h.uploaded()!;
    for (let y = 0; y < 5; y++) for (let x = 0; x < 9; x++) expect(upload[y * 9 + x]).toBeCloseTo(original[(4 - y) * 9 + x]! / 255);
    h.owner.undo(); expect(h.present()).toBe(false); h.owner.redo(); expect(h.uploaded()).toEqual(upload);
    expect(h.owner.verifyInstalled()).toBe(true); expect(h.recovery).not.toHaveBeenCalled();
    h.owner.disposeRetainedData(); expect(h.owner.verifyInstalled()).toBe(false); expect(h.present()).toBe(true);
  });
  it('undoes a mask that a later edit and its own Undo put back, and refuses one with other pixels', () => {
    const h = maskHarness(undefined, true); expect(h.owner.prepare()).toBe(true);
    h.rebuild(); expect(h.owner.verifyInstalled()).toBe(true);
    h.owner.undo(); expect(h.present()).toBe(false); expect(h.recovery).not.toHaveBeenCalled();
    h.owner.redo(); h.rebuild(); h.faults.corrupt = true;
    expect(h.owner.verifyInstalled()).toBe(false); expect(() => h.owner.undo()).toThrow('cp-mask-undo-unavailable');
    expect(h.present()).toBe(true);
  });
  it.each(['create', 'corrupt'] as const)('cleans the entire newly allocated mask/dummy resource after %s failure', fault => {
    const h = maskHarness(); h.faults[fault] = true;
    expect(h.owner.prepare()).toBe(false); expect(h.present()).toBe(false); expect(h.owner.isBlocked()).toBe(false);
    expect(h.bridge.disposeLayer).toHaveBeenCalled(); expect(h.recovery).not.toHaveBeenCalled();
  });
  it('blocks unproven cleanup and never publishes a mask on changed source authority', () => {
    const h = maskHarness(); h.faults.create = true; h.faults.disposal = true;
    expect(h.owner.prepare()).toBe(false); expect(h.owner.isBlocked()).toBe(true); expect(h.recovery).toHaveBeenCalled();
    const changed = maskHarness(); changed.changeSource(); expect(changed.owner.prepare()).toBe(false); expect(changed.bridge.createMask).not.toHaveBeenCalled();
  });

  it('installs canonical mask bytes through prepareAsync, preserves Undo/Redo, and fails closed on GPU mismatch or cancellation', async () => {
    const h = maskHarness();
    const original = h.alpha8.slice();
    h.alpha8.fill(0);
    expect(await h.owner.prepareAsync!()).toBe(true);
    expect(h.asyncUploaded()).toEqual(original);
    expect(h.owner.verifyInstalled()).toBe(true);
    h.owner.undo();
    expect(h.present()).toBe(false);
    h.owner.redo();
    expect(h.owner.verifyInstalled()).toBe(true);
    expect(h.recovery).not.toHaveBeenCalled();

    const mismatch = maskHarness();
    mismatch.faults.asyncReject = true;
    expect(await mismatch.owner.prepareAsync!()).toBe(false);
    expect(mismatch.present()).toBe(false);
    expect(mismatch.owner.isBlocked()).toBe(false);
    expect(mismatch.recovery).not.toHaveBeenCalled();

    const cancelled = maskHarness();
    const controller = new AbortController();
    const pending = cancelled.owner.prepareAsync!(controller.signal);
    controller.abort();
    expect(await pending).toBe(false);
    expect(cancelled.present()).toBe(false);
    expect(cancelled.owner.isBlocked()).toBe(false);
    expect(cancelled.recovery).not.toHaveBeenCalled();
  });
});


describe('independent frozen native reference owner', () => {
  const reference = (): RawTextureSnapshot => ({ version: 1, role: 'resource-color', origin: 'webgl-lower-left', width: 9, height: 5, storage: 'rgba8',
    data: Uint8Array.from({ length: 180 }, (_, index) => index % 4 === 3 ? 255 : index % 231) });
  it('retains an independent native reference and exact mask across Undo and Redo', () => {
    const raw = reference(); const expected = structuredClone(raw); const h = maskHarness(raw);
    expect(h.owner.retainedMemoryBytes).toBe(225); raw.data.fill(0); h.alpha8.fill(255);
    expect(h.owner.prepare()).toBe(true); expect(h.restored[0]).toEqual(expected);
    h.owner.undo(); expect(h.present()).toBe(false); h.owner.redo(); expect(h.restored[1]).toEqual(expected);
    expect(h.owner.verifyInstalled()).toBe(true); expect(h.recovery).not.toHaveBeenCalled();
  });
  it('refuses translucent references and cleans partial checked restore failures', () => {
    const raw = reference(); raw.data[3] = 200; expect(maskHarness(raw).owner).toBeNull();
    const h = maskHarness(reference()); h.faults.restore = true;
    expect(h.owner.prepare()).toBe(false); expect(h.present()).toBe(false); expect(h.owner.isBlocked()).toBe(false);
  });
});
