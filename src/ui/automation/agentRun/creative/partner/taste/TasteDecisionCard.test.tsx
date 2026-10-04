// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentAttemptV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { TasteDecisionCard } from './TasteDecisionCard';
import type { TasteDecisionCardProps } from './tastePresentationTypes';
import { TASTE_COPY as copy } from './tasteCopy';

afterEach(cleanup);
const attempt: CreativeAssignmentAttemptV1 = { sessionId: 'session', assignmentId: 'assignment', intentRevision: 1, workEpoch: 2,
  attemptId: 'attempt', parentBranchId: 'base', origin: 'local', source: { documentId: 'photo', revision: 0, replacementEpoch: 0,
    historyEpoch: 0, resourceGeneration: 0, rendererGeneration: 0, width: 2, height: 2, sourceDigest: 'a'.repeat(64), sourceDigestAlgorithm: 'sha256-native-source-v1', sourceTier: 'S0' } };
function props(): TasteDecisionCardProps {
  return { decision: { decisionId: 'q', kind: 'taste', attempt, branchIds: ['A', 'B'], clauseIds: [], delegatedResolutionAllowed: false },
    axis: 'temperature', previews: [
      { frame: { frameId: 'frameA', branchId: 'A', graphDigest: 'a'.repeat(64), attempt, renderGeneration: 0, quality: 'exact' }, imageUrl: 'blob:A', width: 2, height: 2, coordinate: -120 },
      { frame: { frameId: 'frameB', branchId: 'B', graphDigest: 'b'.repeat(64), attempt, renderGeneration: 0, quality: 'exact' }, imageUrl: 'blob:B', width: 2, height: 2, coordinate: 120 },
    ], viewedBranchId: 'A', answeredQuestions: 0, status: 'ready', compact: true, viewport: { zoom: 2, panX: 5, panY: -4 },
    onView: vi.fn(), onAnswer: vi.fn(), onDone: vi.fn(), onStop: vi.fn() };
}
function loadImages() {
  for (const img of screen.getAllByRole('img', { hidden: true })) {
    Object.defineProperties(img, { naturalWidth: { value: 2 }, naturalHeight: { value: 2 } }); fireEvent.load(img);
  }
}
describe('controlled taste decision content', () => {
  it('requires both matching decoded previews; phone viewing never records a preference', async () => {
    const value = props(); const user = userEvent.setup(); render(<TasteDecisionCard {...value} />);
    expect((screen.getByRole('button', { name: copy.preferA }) as HTMLButtonElement).disabled).toBe(true);
    loadImages();
    await user.click(screen.getByRole('button', { name: copy.viewOnPhoto(copy.b) }));
    expect(value.onView).toHaveBeenCalledWith('B'); expect(value.onAnswer).not.toHaveBeenCalled();
    const images = screen.getAllByRole('img', { hidden: true });
    expect(images[0]!.getAttribute('style')).toBe(images[1]!.getAttribute('style'));
    await user.click(screen.getByRole('button', { name: copy.preferB }));
    expect(value.onAnswer).toHaveBeenCalledExactlyOnceWith('q', 'prefer-b');
    expect((screen.getByRole('button', { name: copy.preferB }) as HTMLButtonElement).disabled).toBe(true);
  });
  it('exposes native photo views on desktop, preserves focus while pending, and never records a preference by viewing', async () => {
    const value = props(), user = userEvent.setup();
    const mounted = render(<TasteDecisionCard {...value} compact={false} />); loadImages();
    const viewA = screen.getByRole('button', { name: copy.viewOnPhoto(copy.a) });
    const viewB = screen.getByRole('button', { name: copy.viewOnPhoto(copy.b) });
    expect(viewA.getAttribute('aria-pressed')).toBe('true'); expect(viewB.getAttribute('aria-pressed')).toBe('false');
    await user.click(viewA); expect(value.onView).not.toHaveBeenCalled();
    viewB.focus(); await user.keyboard('{Enter}'); expect(value.onView).toHaveBeenCalledExactlyOnceWith('B');
    expect(value.onAnswer).not.toHaveBeenCalled(); expect(value.onDone).not.toHaveBeenCalled();
    mounted.rerender(<TasteDecisionCard {...value} compact={false} status="preparing" />);
    expect(document.activeElement).toBe(viewB); expect(viewB.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{Enter}'); expect(value.onView).toHaveBeenCalledOnce();
    mounted.rerender(<TasteDecisionCard {...value} compact={false} viewedBranchId="B" />);
    expect(document.activeElement).toBe(viewB); expect(viewB.getAttribute('aria-pressed')).toBe('true');
    expect(viewA.getAttribute('aria-pressed')).toBe('false');
    await user.click(viewA); expect(value.onView).toHaveBeenLastCalledWith('A'); expect(value.onView).toHaveBeenCalledTimes(2);
    expect(value.onAnswer).not.toHaveBeenCalled();
  });

  it('never implies a native A view for an unknown identity and keeps view actions unavailable after preview failure', async () => {
    const value = props(), user = userEvent.setup();
    render(<TasteDecisionCard {...value} compact={false} viewedBranchId="unknown-branch" />);
    const viewA = screen.getByRole('button', { name: copy.viewOnPhoto(copy.a) });
    const viewB = screen.getByRole('button', { name: copy.viewOnPhoto(copy.b) });
    expect(viewA.getAttribute('aria-pressed')).toBe('false'); expect(viewB.getAttribute('aria-pressed')).toBe('false');
    await user.click(viewB); expect(value.onView).not.toHaveBeenCalled();
    loadImages(); await user.click(viewB); expect(value.onView).toHaveBeenCalledExactlyOnceWith('B');
    fireEvent.error(screen.getAllByRole('img', { hidden: true })[0]);
    expect(screen.getByRole('status').textContent).toBe(copy.previewUnavailable);
    expect(viewA.getAttribute('aria-disabled')).toBe('true'); expect(viewB.getAttribute('aria-disabled')).toBe('true');
    await user.click(viewA); expect(value.onView).toHaveBeenCalledOnce(); expect(value.onAnswer).not.toHaveBeenCalled();
  });

  it('sends Neither distinctly and Done only returns to the favorite', async () => {
    const value = props(); const user = userEvent.setup(); render(<TasteDecisionCard {...value} compact={false} />); loadImages();
    screen.getByRole('button', { name: copy.neither }).focus(); await user.keyboard('{Enter}');
    expect(value.onAnswer).toHaveBeenCalledExactlyOnceWith('q', 'neither');
    await user.click(screen.getByRole('button', { name: copy.done })); expect(value.onDone).toHaveBeenCalledOnce();
    expect(screen.queryByRole('button', { name: ASK_COPY.keep })).toBeNull();
  });
  it('withdraws actions on stale frames, exhaustion or image failure and retains Stop while preparing', async () => {
    const value = props(); const user = userEvent.setup(); const view = render(<TasteDecisionCard {...value} />); loadImages();
    fireEvent.error(screen.getAllByRole('img', { hidden: true })[0]!);
    expect((screen.getByRole('button', { name: copy.preferA }) as HTMLButtonElement).disabled).toBe(true);
    view.rerender(<TasteDecisionCard {...value} answeredQuestions={3} />);
    expect(screen.getByRole('status').textContent).toBe(copy.finished);
    view.rerender(<TasteDecisionCard {...value} status="preparing" />);
    await user.click(screen.getByRole('button', { name: copy.stop })); expect(value.onStop).toHaveBeenCalledOnce();
    view.rerender(<TasteDecisionCard {...value} decision={{ ...value.decision, attempt: { ...attempt, workEpoch: 3 } }} />);
    expect(screen.getByRole('status').textContent).toBe(copy.unavailable);
  });
});
