import { describe, expect, it, vi } from 'vitest';
import { createWorkspaceSlice, type WorkspaceSliceState } from './workspaceSlice';

function harness(assertWorkspaceMutationAllowed = vi.fn()) {
  let state = { document: null, selectedEffectId: null } as WorkspaceSliceState;
  const set = (partial: Partial<WorkspaceSliceState> | ((current: WorkspaceSliceState) => Partial<WorkspaceSliceState>)) => {
    state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
  };
  const slice = createWorkspaceSlice({ set, get: () => state, assertWorkspaceMutationAllowed });
  state = { ...state, ...slice };
  return { get: () => state, slice, assertWorkspaceMutationAllowed };
}

describe('explicit human Ask navigation', () => {
  it('leaves an empty Hub while retaining the generic close guard and all editor settings', () => {
    const current = harness();
    current.slice.setHubOpen(false);
    expect(current.get().hubOpen).toBe(true);
    const before = current.get();
    current.slice.leaveHubForAsk();
    expect(current.get()).toEqual({ ...before, hubOpen: false });
    expect(current.get().document).toBeNull();
    expect(current.assertWorkspaceMutationAllowed).toHaveBeenCalledTimes(2);
    current.slice.setHubOpen(true);
    expect(current.get().hubOpen).toBe(true);
  });

  it('checks the workspace mutation boundary before changing navigation', () => {
    const denied = harness(vi.fn(() => { throw new Error('workspace denied'); }));
    const before = denied.get();
    expect(() => denied.slice.leaveHubForAsk()).toThrow('workspace denied');
    expect(denied.get()).toBe(before);
  });
});
