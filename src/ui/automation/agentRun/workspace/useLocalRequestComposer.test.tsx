// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useLocalRequestComposer, type CaptureLocalRequestComposerOwner } from './useLocalRequestComposer';

afterEach(cleanup);

describe('local request composer ownership', () => {
  it('retires on the next commit when owner identity changes while rendered words and source stay equal', () => {
    let current = true;
    const replace = vi.fn(() => current);
    const captureOwner: CaptureLocalRequestComposerOwner = () => ({ kind: 'accepted', owner: { isCurrent: () => current, replace } });
    const props = { captureOwner, goal: 'Brighten', source: 'same-source', readOnly: false };
    const h = renderHook(() => useLocalRequestComposer(props));
    act(() => { h.result.current.open(); });
    expect(h.result.current.visit?.retired).toBe(false);
    current = false;
    h.rerender();
    expect(h.result.current.visit?.retired).toBe(true);
    act(() => { expect(h.result.current.useRequest('New request')).toBe(false); });
    expect(replace).not.toHaveBeenCalled();
  });

  it('checks synchronous ownership again before replacement even without another render', () => {
    let current = true;
    const replace = vi.fn(() => current);
    const onInserted = vi.fn();
    const captureOwner: CaptureLocalRequestComposerOwner = () => ({ kind: 'accepted', owner: { isCurrent: () => current, replace } });
    const h = renderHook(() => useLocalRequestComposer({ captureOwner, goal: 'Brighten', source: 'same-source', readOnly: false, onInserted }));
    act(() => { h.result.current.open(); });
    current = false;
    act(() => { expect(h.result.current.useRequest('New request')).toBe(false); });
    expect(h.result.current.visit?.retired).toBe(true);
    expect(replace).not.toHaveBeenCalled();
    expect(onInserted).not.toHaveBeenCalled();
  });
});
