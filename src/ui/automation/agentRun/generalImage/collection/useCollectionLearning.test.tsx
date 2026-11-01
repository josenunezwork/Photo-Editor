// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCollectionLearning } from './useCollectionLearning';
import { COLLECTION_LEARNING_COPY as COPY } from './collectionLearningCopy';
const mocks = vi.hoisted(() => ({ capture: vi.fn(async () => ({})), issue: vi.fn(async () => ({})) }));
vi.mock('@/lib/automation/generalImage/collection/collectionLearningHandoff', () => ({ captureCollectionLearningDraftLifecycle: mocks.capture, issueCollectionLearningSourceRequest: mocks.issue }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const entry = { memberId: 'source', ordinal: 0, status: 'ready', name: 'local.png' } as never;
function setup(result: object) {
  const open = vi.fn(async (_request: unknown, _signal: AbortSignal) => result as never); const onDevelopMethod = vi.fn(); const onNotice = vi.fn();
  const input = { projectId: 'project', goal: 'Warm the photo', criteria: '', registry: {} as never, census: [entry], inactive: false, unsubmitted: true, actions: { openGeneralImageCollectionLearningSource: open } as never, onDevelopMethod, pairingAddress: 'pair', onNotice };
  const hook = renderHook(props => useCollectionLearning(props), { initialProps: input });
  return { ...hook, input, open, onDevelopMethod, onNotice };
}
describe('retained draft method-development handoff', () => {
  it('retains the settled signal while parked but invalidates on actual draft replacement', async () => {
    const state = setup({ status: 'ready' });
    await act(async () => { await state.result.current.beginSources(); });
    act(() => state.result.current.setSelected('source'));
    await act(async () => { await state.result.current.develop(); });
    const signal = state.open.mock.calls[0][1];
    expect(state.onDevelopMethod).toHaveBeenCalledOnce();
    state.rerender({ ...state.input, inactive: true });
    expect(signal.aborted).toBe(false);
    await act(async () => { await state.result.current.develop(); });
    expect(state.open).toHaveBeenCalledOnce();
    state.rerender({ ...state.input, goal: 'A changed goal' });
    expect(signal.aborted).toBe(true);
  });
  it('reports an opened document without starting a learning task when capture fails', async () => {
    const state = setup({ status: 'opened-without-capture' });
    await act(async () => { await state.result.current.beginSources(); });
    act(() => state.result.current.setSelected('source'));
    await act(async () => { await state.result.current.develop(); });
    expect(state.onDevelopMethod).not.toHaveBeenCalled();
    expect(state.onNotice).toHaveBeenCalledWith(COPY.opened);
  });
});
