// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CreativeAssignmentAttemptV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { TasteDecisionCard } from './TasteDecisionCard';
import { TasteAttributeChips } from './TasteAttributeChips';
import { TasteVetoCard } from './TasteVetoCard';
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
    await user.click(screen.getByRole('button', { name: copy.b }));
    expect(value.onView).toHaveBeenCalledWith('B'); expect(value.onAnswer).not.toHaveBeenCalled();
    const images = screen.getAllByRole('img', { hidden: true });
    expect(images[0]!.getAttribute('style')).toBe(images[1]!.getAttribute('style'));
    await user.click(screen.getByRole('button', { name: copy.preferB }));
    expect(value.onAnswer).toHaveBeenCalledExactlyOnceWith('q', 'prefer-b');
    expect((screen.getByRole('button', { name: copy.preferB }) as HTMLButtonElement).disabled).toBe(true);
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
  it('shows exact source attribution and allows removing an unavailable source binding', async () => {
    const onInspect = vi.fn(), onRemove = vi.fn(); const user = userEvent.setup();
    render(<TasteAttributeChips attributes={[{ label: 'A', available: false,
      provenance: { property: 'temperature', sourceBranchId: 'A', sourceGraphDigest: 'a'.repeat(64), sourceInstanceId: 'warmth' } }]}
      onInspect={onInspect} onRemove={onRemove} />);
    expect(screen.getByText(copy.attribution('temperature', 'A'))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: copy.source('A') })); expect(onInspect).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: copy.removeAttribute(copy.attribution('temperature', 'A')) }));
    expect(onRemove).toHaveBeenCalledWith('temperature');
  });
  it('requires a separately inspected counterexample before confirming a veto', async () => {
    const onPropose = vi.fn(), onConfirm = vi.fn(), onRevisit = vi.fn(); const user = userEvent.setup();
    const view = render(<TasteVetoCard axis="temperature" status="choose" onPropose={onPropose} onConfirm={onConfirm} onRevisit={onRevisit} />);
    await user.click(screen.getByRole('button', { name: copy.tooWarm })); expect(onPropose).toHaveBeenCalledWith('too-high'); expect(onConfirm).not.toHaveBeenCalled();
    view.rerender(<TasteVetoCard axis="temperature" status="inspect" onPropose={onPropose} onConfirm={onConfirm} onRevisit={onRevisit} />);
    await user.click(screen.getByRole('button', { name: copy.no })); expect(onConfirm).toHaveBeenCalledWith(false);
  });
});
