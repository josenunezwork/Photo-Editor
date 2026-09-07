import { describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentGraphFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentDraftV1, CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerPreviewSchedulerV1 } from './previewSchedulerPort';
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(accept => { resolve = accept; }); return { resolve, promise }; }
function setup() {
  const attempt = creativeAssignmentAttemptFixtureV1();
  const draft: CreativeAssignmentDraftV1 = { assignmentId: attempt.assignmentId, branchId: 'branch-1', parentBranchId: null, intentRevision: 1,
    sourceDigest: attempt.source.sourceDigest, graphDigest: 'b'.repeat(64), graph: creativeAssignmentGraphFixtureV1() };
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame-1', branchId: draft.branchId, graphDigest: draft.graphDigest, attempt, renderGeneration: 1, quality: 'progressive' };
  const callbacks = new Map<number, () => void>(); let sequence = 0, live = true;
  const draw = { progressive: vi.fn(async () => frame as CreativeAssignmentFrameV1 | null), exact: vi.fn(async () => ({ code: 'draft-ready' as const, draft, frame: { ...frame, quality: 'exact' as const }, evidence: [] })) };
  const controller = new AbortController(), onProgressive = vi.fn();
  const input = { attempt, draft, signal: controller.signal, draw, onProgressive, isCurrent: () => live,
    requestFrame: (callback: () => void) => { const id = ++sequence; callbacks.set(id, callback); return id; }, cancelFrame: (id: number) => { callbacks.delete(id); } };
  const scheduler = createCreativePartnerPreviewSchedulerV1(input)!;
  const tick = async () => { const tasks = [...callbacks.values()]; callbacks.clear(); tasks.forEach(task => task()); for (let i = 0; i < 8; i += 1) await Promise.resolve(); };
  return { input, scheduler, draw, callbacks, frame, controller, onProgressive, tick, stale: () => { live = false; } };
}
describe('one-candidate progressive cadence', () => {
  it('coalesces a burst into one draw and reports only progressive display', async () => {
    const h = setup(); for (let i = 0; i < 50; i += 1) expect(h.scheduler.requestProgressive()).toBe(true);
    expect(h.callbacks.size).toBe(1); await h.tick(); expect(h.draw.progressive).toHaveBeenCalledTimes(1);
    expect(h.onProgressive).toHaveBeenCalledWith(h.frame); expect(h.draw.exact).not.toHaveBeenCalled(); h.scheduler.dispose();
  });
  it('settles once, discards a queued progressive frame and returns the exact native result', async () => {
    const h = setup(); h.scheduler.requestProgressive(); const settled = h.scheduler.settle();
    expect(h.scheduler.settle()).toBe(settled); expect(h.scheduler.requestProgressive()).toBe(false);
    const result = await settled; expect(result.code).toBe('draft-ready'); expect(h.callbacks.size).toBe(0); expect(h.draw.progressive).not.toHaveBeenCalled(); expect(h.draw.exact).toHaveBeenCalledTimes(1);
  });
  it('serializes exact drawing after in-flight progressive work and suppresses its stale presentation', async () => {
    const h = setup(), pending = deferred<CreativeAssignmentFrameV1 | null>(); h.draw.progressive.mockReturnValue(pending.promise);
    h.scheduler.requestProgressive(); await h.tick(); const final = h.scheduler.settle(); expect(h.draw.exact).not.toHaveBeenCalled();
    pending.resolve(h.frame); await final; expect(h.onProgressive).not.toHaveBeenCalled(); expect(h.draw.exact).toHaveBeenCalledTimes(1);
  });
  it('cancellation resolves a settle even when a native progressive promise never resolves', async () => {
    const h = setup(); h.draw.progressive.mockReturnValue(new Promise(() => undefined)); h.scheduler.requestProgressive(); await h.tick();
    const final = h.scheduler.settle(); h.controller.abort(); await expect(final).resolves.toEqual({ code: 'refused', reason: 'cancelled' }); expect(h.draw.exact).not.toHaveBeenCalled();
  });
  it('cannot upgrade progressive quality or accept a different candidate binding', async () => {
    const h = setup(); h.draw.progressive.mockResolvedValue({ ...h.frame, quality: 'exact' }); h.scheduler.requestProgressive(); await h.tick(); expect(h.onProgressive).not.toHaveBeenCalled();
    h.draw.exact.mockResolvedValue({ code: 'draft-ready', draft: (await h.draw.exact()).draft, frame: { ...h.frame, quality: 'exact', graphDigest: 'c'.repeat(64) }, evidence: [] });
    await expect(h.scheduler.settle()).resolves.toEqual({ code: 'refused', reason: 'stale-frame' });
  });
  it('suppresses presentation when the currentness callback synchronously cancels', async () => {
    const h = setup(); let cancelOnRead = false;
    const scheduler = createCreativePartnerPreviewSchedulerV1({ ...h.input, isCurrent: () => { if (cancelOnRead) h.controller.abort(); return true; } })!;
    h.draw.progressive.mockImplementation(async () => { cancelOnRead = true; return h.frame; });
    scheduler.requestProgressive(); await h.tick(); expect(h.onProgressive).not.toHaveBeenCalled();
    await expect(scheduler.settle()).resolves.toEqual({ code: 'refused', reason: 'cancelled' });
  });
  it('rejects source drift after a native await', async () => {
    const h = setup(), pending = deferred<Awaited<ReturnType<typeof h.draw.exact>>>(); const result = await h.draw.exact(); h.draw.exact.mockReturnValue(pending.promise);
    const final = h.scheduler.settle(); h.stale(); pending.resolve(result); await expect(final).resolves.toEqual({ code: 'refused', reason: 'stale-frame' });
  });
});
