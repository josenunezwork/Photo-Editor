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
    finish(); await work; expect(controller.getView()).toBe(expected); expect(port.snapshot).not.toHaveBeenCalled();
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
