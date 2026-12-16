// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { canvasPresentationHeld } from '@/lib/shell/canvasPresentationHold';
import { askStageCopy } from './askCopy';
import { useAskKeep } from './useAskKeep';

/** Every amount at zero: the photo as it was after "undo that", but a real change where it takes a kept look away. */
function zeroed(view: CreativeAssignmentViewV1): CreativeAssignmentViewV1 {
  const draft = view.currentDraft!;
  const operations = draft.graph.operations.map(operation => ({ ...operation, ...Object.fromEntries(
    Object.entries(operation).filter(([key, value]) => typeof value === 'number' && /Permille$|MilliEv$/u.test(key)).map(([key]) => [key, 0])) }));
  return { ...view, currentDraft: { ...draft, graph: { ...draft.graph, operations } } } as CreativeAssignmentViewV1;
}

describe('Ask Keep on a draft that changes nothing', () => {
  it('goes by the check against the photo as kept, not by amounts at zero', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    expect(view.currentDraft!.graph.operations.length).toBeGreaterThan(0);
    const real = renderHook(() => useAskKeep({ view, onKeep: vi.fn(), progressing: false }));
    expect(real.result.current.samePhoto).toBe(false);
    expect(real.result.current.canKeep).toBe(true);
    const opposite = renderHook(() => useAskKeep({ view: zeroed(view), onKeep: vi.fn(), progressing: false }));
    expect(opposite.result.current).toMatchObject({ canKeep: true, samePhoto: false });
    const back = { ...view, actions: { ...view.actions, keep: { enabled: false, reason: 'invalid-input' } } } as CreativeAssignmentViewV1;
    const undone = renderHook(() => useAskKeep({ view: back, onKeep: vi.fn(), progressing: false }));
    expect(undone.result.current.samePhoto).toBe(true);
    expect(undone.result.current.canKeep).toBe(false);
  });
});

describe('Ask Keep holds the draft on the photo while it settles', () => {
  it('holds the canvas from the click until the Keep settles, kept or refused', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    for (const settle of ['resolve', 'reject'] as const) {
      let finish!: () => void; let fail!: () => void;
      const onKeep = vi.fn(() => new Promise<void>((resolve, reject) => { finish = resolve; fail = () => reject(new Error('refused')); }));
      const hook = renderHook(() => useAskKeep({ view, onKeep, progressing: false }));
      expect(canvasPresentationHeld()).toBe(false);
      act(() => hook.result.current.keep());
      expect(onKeep).toHaveBeenCalledOnce();
      expect(canvasPresentationHeld()).toBe(true);
      // A second Keep while the first settles is refused and opens no second hold.
      act(() => hook.result.current.keep());
      expect(onKeep).toHaveBeenCalledOnce();
      await act(async () => { if (settle === 'resolve') finish(); else fail(); });
      expect(canvasPresentationHeld()).toBe(false);
      hook.unmount();
    }
  });
});

describe('Ask Keep after a Stop', () => {
  it('gives the same reason as the thread, which names Continue', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const view = { ...checked, execution: 'stopped',
      actions: { ...checked.actions, keep: { enabled: false, reason: 'cancelled' } } } as CreativeAssignmentViewV1;
    const { result } = renderHook(() => useAskKeep({ view, onKeep: vi.fn(), progressing: false }));
    expect(result.current.reason).toBe(askStageCopy(view));
    expect(result.current.reason).toContain('Continue');
  });
});
