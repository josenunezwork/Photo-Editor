import { describe, expect, it, vi } from 'vitest';
import { createCreativePartnerNativeResourceRegistryV1 } from './creativePartnerNativeResources';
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

});
