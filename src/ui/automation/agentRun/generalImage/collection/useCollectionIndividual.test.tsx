// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCollectionIndividual } from './useCollectionIndividual';
import { CollectionIndividualControls } from './CollectionIndividualControls';
import { COLLECTION_INDIVIDUAL_COPY as COPY } from './collectionIndividualCopy';
const mocks = vi.hoisted(() => ({ issue: vi.fn(), release: vi.fn() }));
vi.mock('@/lib/automation/generalImage/collection/collectionIndividualEditSource', () => ({ issueCollectionIndividualSourceRequest: mocks.issue, releaseCollectionIndividualSourceRequest: mocks.release }));
afterEach(() => { cleanup(); vi.clearAllMocks(); });
const snapshot = { manifestDigest: 'digest', fence: { projectId: 'project', collectionId: 'collection', projectIncarnation: 'incarnation', collectionEpoch: 'epoch', generation: 1, forgetEpoch: null, eraseEpoch: null } } as never;
const item = { memberId: 'member', name: 'local.png', revision: 2, executionState: 'needs-repair' } as never;
function setup() {
  const open = vi.fn(async (_request: unknown, _signal: AbortSignal) => ({ status: 'ready' }) as never);
  const onEditIndividually = vi.fn(); const onNotice = vi.fn();
  const input = { snapshot, store: {} as never, registry: {} as never, inactive: false, unavailable: false, historyRefreshToken: 0, actions: { openGeneralImageCollectionIndividualSource: open } as never, pairingAddress: 'pair', onEditIndividually, onNotice };
  const hook = renderHook(props => useCollectionIndividual(props), { initialProps: input });
  return { ...hook, input, open, onEditIndividually, onNotice };
}
describe('individual original handoff', () => {
  it('retains a checked request while parked, then releases it on explicit return', async () => {
    const request = {}; mocks.issue.mockResolvedValue({ status: 'ready', request }); const state = setup();
    await act(async () => { await state.result.current.open(item); });
    const signal = state.open.mock.calls[0][1];
    expect(state.onEditIndividually).toHaveBeenCalledOnce(); expect(mocks.release).not.toHaveBeenCalled();
    state.rerender({ ...state.input, inactive: true });
    expect(signal.aborted).toBe(false);
    state.rerender({ ...state.input, historyRefreshToken: 1 });
    expect(signal.aborted).toBe(true); expect(mocks.release).toHaveBeenCalledWith(request);
  });
  it('requests one explicit original only when the checked source issuer needs it', async () => {
    mocks.issue.mockResolvedValue({ status: 'source-required' }); const state = setup();
    await act(async () => { await state.result.current.open(item); });
    expect(state.result.current.sourceRequired).toBe(true); expect(state.open).not.toHaveBeenCalled();
    const file = new File(['original'], 'original.png', { type: 'image/png' });
    mocks.issue.mockResolvedValue({ status: 'refused' });
    await act(async () => { await state.result.current.open(item, file); });
    expect(mocks.issue).toHaveBeenLastCalledWith(expect.objectContaining({ original: file, item }));
    expect(state.result.current.sourceRequired).toBe(true); expect(state.open).not.toHaveBeenCalled();
    expect(state.onNotice).toHaveBeenCalledWith(COPY.failed);
  });
  it('refuses inactive admission and releases late issuance after cancellation', async () => {
    const state = setup(); state.rerender({ ...state.input, inactive: true });
    await act(async () => { await state.result.current.open(item); }); expect(mocks.issue).not.toHaveBeenCalled();
    state.rerender(state.input);
    let resolve!: (value: unknown) => void; mocks.issue.mockReturnValue(new Promise(value => { resolve = value; }));
    let opening!: Promise<void>;
    act(() => { opening = state.result.current.open(item); });
    act(() => state.result.current.cancel());
    const request = {}; await act(async () => { resolve({ status: 'ready', request }); await opening; });
    expect(mocks.release).toHaveBeenCalledWith(request); expect(state.open).not.toHaveBeenCalled();
  });
  it('keeps cancellation reachable while the exact original is opening', () => {
    const cancel = vi.fn(); render(<CollectionIndividualControls name="local.png" sourceRequired={false} opening disabled={false} onFile={vi.fn()} onCancel={cancel} />);
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel })); expect(cancel).toHaveBeenCalledOnce();
    expect(screen.queryByLabelText(COPY.original)).toBeNull();
  });
});
