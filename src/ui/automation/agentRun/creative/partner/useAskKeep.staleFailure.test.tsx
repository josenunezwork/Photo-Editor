// @vitest-environment jsdom
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentCheckedViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentViewV1 } from '@/lib/automation/agent/creativePartner/assignmentView';
import { AskDraftBar } from './AskPhotoDraft';
import { ASK_COPY, ASK_REFUSAL_COPY } from './askCopy';
import { ASK_DRAFT_BAR_COPY } from './askDraftBarCopy';
import { useAskKeep, type AskKeepControl } from './useAskKeep';

afterEach(() => { cleanup(); vi.restoreAllMocks(); document.body.replaceChildren(); });

/** The same draft under a new review: a new request, a Discard and a new draft, or a strength change. */
function nextReview(view: CreativeAssignmentViewV1): CreativeAssignmentViewV1 {
  return { ...view, publicationReview: { ...view.publicationReview!, reviewId: `${view.publicationReview!.reviewId}-next` } };
}

describe('a failed Keep belongs to the draft it was pressed on', () => {
  it('says the Keep failed in Keep words, and forgets it once another review is on the photo', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const onKeep = vi.fn(() => Promise.reject(new Error('storage')));
    const hook = renderHook((current: CreativeAssignmentViewV1) => useAskKeep({ view: current, onKeep, progressing: false }), { initialProps: view });
    await act(async () => { hook.result.current.keep(); await Promise.resolve(); });
    expect(onKeep).toHaveBeenCalledOnce();
    expect(hook.result.current.failure).toBe(ASK_DRAFT_BAR_COPY.keepFailed);
    expect(hook.result.current.failure).not.toBe(ASK_COPY.failedAction);
    // Same review, same draft: still said, and Keep is offered again.
    hook.rerender(view);
    expect(hook.result.current.failure).toBe(ASK_DRAFT_BAR_COPY.keepFailed);
    expect(hook.result.current.canKeep).toBe(true);
    hook.rerender(nextReview(view));
    expect(hook.result.current.failure).toBeNull();
    hook.rerender({ ...view, publicationReview: null });
    expect(hook.result.current.failure).toBeNull();
  });

  it('a host that throws reads the same Keep words', async () => {
    const view = await creativeAssignmentCheckedViewFixtureV1();
    const hook = renderHook(() => useAskKeep({ view, onKeep: () => { throw new Error('storage'); }, progressing: false }));
    act(() => hook.result.current.keep());
    expect(hook.result.current.failure).toBe(ASK_DRAFT_BAR_COPY.keepFailed);
  });
});

describe('a draft whose photo cannot be read', () => {
  it('says so on the bar and in the Keep reason, instead of still checking', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const view = (reason: 'proof-unavailable' | 'busy'): CreativeAssignmentViewV1 => ({ ...checked, publicationReview: null,
      actions: { ...checked.actions, keep: { enabled: false, reason } } });
    const hook = renderHook((current: CreativeAssignmentViewV1) => useAskKeep({ view: current, onKeep: vi.fn(), progressing: false }), { initialProps: view('proof-unavailable') });
    expect(hook.result.current).toMatchObject({ checking: true, unchecked: false });
    hook.rerender(view('busy'));
    expect(hook.result.current).toMatchObject({ canKeep: false, checking: false, unchecked: true, reason: ASK_DRAFT_BAR_COPY.uncheckedReason });
    const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    render(<AskDraftBar name="Warmer" keepLabel={ASK_COPY.keep} onDiscard={vi.fn()} discardDisabled={false} holding={false} onHoldChange={vi.fn()} beforeAvailable keep={hook.result.current} />);
    expect(host.querySelector('[data-ask-draft-status]')!.textContent).toBe(ASK_DRAFT_BAR_COPY.unchecked);
    vi.unstubAllGlobals();
  });
});

describe('a draft that could not be shown to do what was asked', () => {
  it('says on the bar what the panel says: the check is over, not still to come', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const view: CreativeAssignmentViewV1 = { ...checked, execution: 'awaiting-choice', publication: 'none', publicationReview: null,
      decision: { decisionId: 'partial-1', kind: 'partial', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-1'], delegatedResolutionAllowed: false },
      brief: { ...checked.brief!, clauses: [{ ...checked.brief!.clauses[0]!, assessment: 'unattempted' }] },
      actions: { ...checked.actions, keep: { enabled: false, reason: 'proof-unavailable' } } };
    const hook = renderHook(() => useAskKeep({ view, onKeep: vi.fn(), progressing: false }));
    expect(hook.result.current).toMatchObject({ canKeep: false, checking: false, unproven: true });
    const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    render(<AskDraftBar name="Warmer" keepLabel={ASK_COPY.keep} onDiscard={vi.fn()} discardDisabled={false} holding={false} onHoldChange={vi.fn()} beforeAvailable keep={hook.result.current} />);
    expect(host.querySelector('[data-ask-draft-status]')!.textContent).not.toBe(ASK_DRAFT_BAR_COPY.unchecked);
    vi.unstubAllGlobals();
  });

  it('says there is nothing to keep when an undo beside an unsupported part empties the draft', async () => {
    const checked = await creativeAssignmentCheckedViewFixtureV1();
    const clause = checked.brief!.clauses[0]!;
    const view: CreativeAssignmentViewV1 = { ...checked, execution: 'awaiting-choice', publication: 'none',
      decision: { decisionId: 'partial-1', kind: 'partial', attempt: creativeAssignmentAttemptFixtureV1(), branchIds: ['branch-1'], clauseIds: ['clause-2'], delegatedResolutionAllowed: false },
      brief: { ...checked.brief!, clauses: [
        { ...clause, assessment: 'mechanically-verified' },
        { ...clause, clauseId: 'clause-2', wording: 'remove the logo', support: 'unsupported', operation: null, assessment: 'unserved' },
      ] },
      actions: { ...checked.actions, keep: { enabled: false, reason: 'invalid-input' } } };
    const hook = renderHook(() => useAskKeep({ view, onKeep: vi.fn(), progressing: false }));
    expect(hook.result.current).toMatchObject({ canKeep: false, samePhoto: true, reason: ASK_COPY.samePhoto });
    expect(hook.result.current.reason).not.toBe(ASK_REFUSAL_COPY['invalid-input']);
    const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    render(<AskDraftBar name="Back to your photo" keepLabel={ASK_COPY.keep} onDiscard={vi.fn()} discardDisabled={false} holding={false} onHoldChange={vi.fn()} beforeAvailable keep={hook.result.current} />);
    expect(host.querySelector<HTMLElement>('[data-ask-draft-status]')?.textContent).toBe(ASK_COPY.samePhoto);
    expect(host.querySelector<HTMLElement>('[data-ask-keep]')?.style.visibility).toBe('hidden');
    vi.unstubAllGlobals();
  });
});

describe('the bar says a Keep failed where it was pressed', () => {
  it('shows the Keep failure in the status line rather than falling back to Draft', () => {
    const host = document.createElement('div'); host.id = 'canvas-workspace'; document.body.append(host);
    vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    const control: AskKeepControl = { canKeep: true, checking: false, pending: false, samePhoto: false, reason: null, failure: null, keep: vi.fn() };
    const props = { name: 'Warmer', keepLabel: ASK_COPY.keep, onDiscard: vi.fn(), discardDisabled: false, holding: false, onHoldChange: vi.fn(), beforeAvailable: true };
    const rendered = render(<AskDraftBar {...props} keep={{ ...control, failure: 'x', pending: false }} />);
    const status = () => host.querySelector<HTMLElement>('[data-ask-draft-status]')!;
    expect(status().dataset.askDraftStatus).toBe('keep-failed');
    expect(status().textContent).toBe(ASK_DRAFT_BAR_COPY.keepFailed);
    // A Keep pressed again settles as "Keeping…", not as the old failure.
    rendered.rerender(<AskDraftBar {...props} keep={{ ...control, failure: 'x', pending: true }} />);
    expect(status().dataset.askDraftStatus).toBe('keeping');
    // At rest the bar names the draft and says nothing else.
    rendered.rerender(<AskDraftBar {...props} keep={control} />);
    expect(status()).toBeNull();
    vi.unstubAllGlobals();
  });
});
