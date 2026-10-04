import { demonstrationWorkspaceFixtureV1 } from './demonstrationWorkspaceFixtures';
import { describe, expect, it, vi } from 'vitest';
import { createDemonstrationWorkspaceControllerV1, type DemonstrationWorkspacePortV1 } from './demonstrationWorkspaceController';

function setup() {
  let invalidate = () => {};
  const rows = [{ commandId: 'native-2', label: 'Change effect parameter', count: 1 }, { commandId: 'native-1', label: 'Earlier adjustment', count: 2 }];
  let finish!: (result: Awaited<ReturnType<DemonstrationWorkspacePortV1['selectHistory']>>) => void;
  const port: DemonstrationWorkspacePortV1 = {
    listHistory: vi.fn(() => ({ listId: 'history-list', rows })),
    selectHistory: vi.fn<DemonstrationWorkspacePortV1['selectHistory']>(() => new Promise(resolve => { finish = resolve; })),
    snapshot: vi.fn(() => null), prepare: vi.fn<DemonstrationWorkspacePortV1['prepare']>(async () => ({ code: 'already-satisfied' })),
    subscribeInvalidation(listener) { invalidate = listener; return vi.fn(); },
  };
  return { port, controller: createDemonstrationWorkspaceControllerV1(port), invalidate: () => invalidate(), finish: () => finish({ code: 'selected' }) };
}
describe('explicit History workspace selection', () => {
  it('opening lists real history but never captures or selects a demonstration', () => {
    const { port, controller } = setup();
    expect(port.listHistory).not.toHaveBeenCalled();
    controller.open();
    expect(port.listHistory).toHaveBeenCalledOnce(); expect(controller.getView().history?.rows).toHaveLength(2);
    expect(port.selectHistory).not.toHaveBeenCalled(); expect(port.snapshot).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled();
  });
  it('selects only an explicitly available suffix bound to the current list', async () => {
    const { port, controller, finish } = setup(); controller.open();
    await controller.select(8); expect(port.selectHistory).not.toHaveBeenCalled();
    const work = controller.select(2);
    expect(port.selectHistory).toHaveBeenCalledWith('history-list', 2, expect.any(AbortSignal));
    expect(controller.getView()).toMatchObject({ selectedCount: 2, checking: true });
    finish(); await work;
    expect(controller.getView()).toMatchObject({ checking: false, refusal: { origin: 'demonstration', reason: 'stale-source' } });
    expect(port.prepare).not.toHaveBeenCalled();
  });
  it.each(['close', 'stop', 'dispose'] as const)('%s aborts selected-history preparation and suppresses its late result', async action => {
    const { port, controller, finish } = setup(); controller.open();
    const work = controller.select(1);
    controller[action](); const expected = controller.getView();
    const signal = vi.mocked(port.selectHistory).mock.calls[0][2]; expect(signal.aborted).toBe(true);
    expect(expected.working).toBe(action !== 'dispose');
    finish(); await work;
    expect(controller.getView()).toEqual({ ...expected, working: false,
      recovery: action === 'stop' ? { ...expected.recovery!, canRecheck: true } : expected.recovery });
    expect(port.snapshot).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled();
  });
  it('native history invalidation clears selected scope without learning from the new edit', async () => {
    const { port, controller, invalidate, finish } = setup(); controller.open();
    const work = controller.select(1); invalidate();
    expect(controller.getView()).toMatchObject({ selectedCount: null, checking: false, refusal: { origin: 'demonstration', reason: 'stale-source' } });
    finish(); await work;
    expect(port.snapshot).not.toHaveBeenCalled(); expect(port.prepare).not.toHaveBeenCalled();
    expect(port.selectHistory).toHaveBeenCalledOnce();
  });
  it('closing and reopening keeps an older pending selection historical', async () => {
    const { port, controller, finish } = setup(); controller.open();
    const first = controller.select(1), finishFirst = finish;
    const firstSignal = vi.mocked(port.selectHistory).mock.calls[0][2];
    controller.close(); controller.open();
    expect(firstSignal.aborted).toBe(true);
    finishFirst(); await first;
    expect(controller.getView()).toMatchObject({ selectedCount: null, checking: false });
  });
  it('keeps a caught private-port failure total and origin-tagged', async () => {
    const { port, controller } = setup(); vi.mocked(port.selectHistory).mockRejectedValue(new Error('native fault'));
    controller.open(); await controller.select(1);
    expect(controller.getView()).toMatchObject({ checking: false, refusal: { origin: 'assignment', reason: 'proof-unavailable' } });
  });
});

describe('staged suffix and checked evidence ownership', () => {
  it('explores and returns to the checked suffix without capturing or replacing its authored note', async () => {
    const { controller, port } = demonstrationWorkspaceFixtureV1();
    controller.open();
    const history = controller.getView().history!;
    expect(controller.stage(history.listId, 1)).toBe(true);
    const first = controller.getView().stagedRange!;
    expect(port.selectHistory).not.toHaveBeenCalled(); expect(port.snapshot).not.toHaveBeenCalled();
    expect(port.prepare).not.toHaveBeenCalled();
    await controller.check(first);
    const checked = controller.getView().review;
    expect(checked.phase).toBe('review');
    controller.explain(checked.reviewId!, 'Preserve this authored direction');
    const authored = controller.getView().review;
    vi.mocked(port.selectHistory).mockClear(); vi.mocked(port.snapshot).mockClear();
    expect(controller.stage(history.listId, 2)).toBe(true);
    expect(controller.getView()).toMatchObject({ rangeMatches: false, checkedRange: first, review: authored });
    await controller.propose(checked.reviewId!);
    expect(port.prepare).not.toHaveBeenCalled();
    expect(controller.returnToChecked()).toBe(true);
    expect(controller.getView()).toMatchObject({ stagedRange: first, checkedRange: first, rangeMatches: true, review: authored });
    expect(port.selectHistory).not.toHaveBeenCalled(); expect(port.snapshot).not.toHaveBeenCalled();
  });

  it('checks a different suffix with fresh proof and restores only words into its fresh empty review', async () => {
    const { controller, port } = demonstrationWorkspaceFixtureV1(); controller.open();
    const list = controller.getView().history!;
    controller.stage(list.listId, 1); await controller.check(controller.getView().stagedRange!);
    const originalId = controller.getView().review.reviewId!;
    controller.explain(originalId, 'Keep the gentle balance');
    const originalRange = controller.getView().checkedRange!;
    controller.stage(list.listId, 2); await controller.check(controller.getView().stagedRange!);
    const freshId = controller.getView().review.reviewId!;
    expect(freshId).not.toBe(originalId);
    expect(port.selectHistory).toHaveBeenNthCalledWith(2, list.listId, 2, expect.any(AbortSignal));
    expect(controller.getView()).toMatchObject({ rangeMatches: true, review: { phase: 'review', explanation: '' },
      noteRecovery: { source: originalRange, text: 'Keep the gentle balance', reviewId: freshId } });
    const captures = vi.mocked(port.snapshot).mock.calls.length;
    expect(controller.usePreviousNote(originalId)).toBe(false);
    expect(controller.usePreviousNote(freshId)).toBe(true);
    expect(controller.usePreviousNote(freshId)).toBe(false);
    expect(controller.getView().review).toMatchObject({ reviewId: freshId, explanation: 'Keep the gentle balance' });
    expect(port.snapshot).toHaveBeenCalledTimes(captures); expect(port.prepare).not.toHaveBeenCalled();
    await controller.propose(originalId); expect(port.prepare).not.toHaveBeenCalled();
    await controller.propose(freshId); expect(port.prepare).toHaveBeenCalledOnce();
  });

  it('retains one displaced note without overwriting newer words or restoring it onto another staged range', async () => {
    const { controller, port } = demonstrationWorkspaceFixtureV1(); controller.open();
    const list = controller.getView().history!;
    await controller.select(1); controller.explain(controller.getView().review.reviewId!, 'Old note');
    await controller.select(2);
    const freshId = controller.getView().review.reviewId!;
    controller.stage(list.listId, 1);
    expect(controller.usePreviousNote(freshId)).toBe(false);
    controller.returnToChecked(); controller.explain(freshId, 'Newer authored note');
    expect(controller.usePreviousNote(freshId)).toBe(false);
    expect(controller.getView().review.explanation).toBe('Newer authored note');
    expect(port.prepare).not.toHaveBeenCalled();
  });

  it('rechecks stopped evidence only after its capture settles and never resumes the old review automatically', async () => {
    const { controller, port } = demonstrationWorkspaceFixtureV1(); controller.open(); await controller.select(1);
    const oldId = controller.getView().review.reviewId!;
    controller.explain(oldId, 'Retain these words');
    let finish!: (value: Awaited<ReturnType<DemonstrationWorkspacePortV1['prepare']>>) => void;
    vi.mocked(port.prepare).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const work = controller.propose(oldId); controller.stop();
    expect(vi.mocked(port.prepare).mock.calls[0][1].aborted).toBe(true);
    const captures = vi.mocked(port.selectHistory).mock.calls.length;
    await controller.recheck(); expect(port.selectHistory).toHaveBeenCalledTimes(captures);
    expect(controller.getView()).toMatchObject({ working: true, review: { phase: 'stopped' }, recovery: { canRecheck: false } });
    finish({ code: 'proposed' }); await work;
    expect(controller.getView()).toMatchObject({ working: false, review: { phase: 'stopped' }, recovery: { canRecheck: true } });
    await controller.recheck();
    const freshId = controller.getView().review.reviewId!;
    expect(freshId).not.toBe(oldId); expect(controller.getView().review.explanation).toBe('');
    expect(controller.usePreviousNote(freshId)).toBe(true);
    expect(controller.getView().review.explanation).toBe('Retain these words');
    expect(port.prepare).toHaveBeenCalledOnce();
  });

  it.each(['close', 'invalidate', 'dispose', 'retireStagingForStop'] as const)('%s retires staged and displaced metadata without a fresh capture', async action => {
    const f = demonstrationWorkspaceFixtureV1(); f.controller.open(); await f.controller.select(1);
    f.controller.explain(f.controller.getView().review.reviewId!, 'Old note'); await f.controller.select(2);
    expect(f.controller.getView().noteRecovery).not.toBeNull();
    const captures = vi.mocked(f.port.selectHistory).mock.calls.length;
    if (action === 'invalidate') f.invalidate(); else f.controller[action]();
    expect(f.controller.getView()).toMatchObject({ stagedRange: null, rangeMatches: false, noteRecovery: null });
    expect(f.controller.usePreviousNote('forged-review')).toBe(false);
    expect(f.port.selectHistory).toHaveBeenCalledTimes(captures); expect(f.port.prepare).not.toHaveBeenCalled();
  });

  it('refuses stale list identities, forged range objects, and recovery-locked checks without invoking native proof', async () => {
    const { controller, port } = demonstrationWorkspaceFixtureV1(); controller.open();
    expect(controller.stage('old-list', 1)).toBe(false);
    expect(controller.stage('native-list', 9)).toBe(false);
    controller.stage('native-list', 1);
    const range = controller.getView().stagedRange!;
    await controller.check({ ...range }); expect(port.selectHistory).not.toHaveBeenCalled();
    vi.mocked(port.selectHistory).mockResolvedValueOnce({ code: 'refused', failure: { origin: 'assignment', reason: 'recovery-required' } });
    await controller.check(range);
    expect(controller.stage('native-list', 2)).toBe(false); expect(controller.returnToChecked()).toBe(false);
    await controller.recheck(); await controller.propose(controller.getView().review.reviewId ?? 'forged');
    expect(port.selectHistory).toHaveBeenCalledOnce(); expect(port.prepare).not.toHaveBeenCalled();
  });
});
