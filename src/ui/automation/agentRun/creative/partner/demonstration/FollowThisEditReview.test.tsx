// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { DemonstrationReviewViewV1 } from '@/automationRuntime/creativePartner/demonstrationCoordinator';
import { creativeAssignmentSourceFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import { FollowThisEditReview } from './FollowThisEditReview';
import { FOLLOW_THIS_EDIT_COPY as COPY, FOLLOW_THIS_EDIT_REFUSAL_COPY } from './followThisEditCopy';
afterEach(cleanup);
const view: DemonstrationReviewViewV1 = { phase: 'review', reviewId: 'review-1', refusal: null, explanation: '',
  example: { code: 'classified', source: creativeAssignmentSourceFixtureV1(), instanceId: 'owned-exposure', scope: { kind: 'whole-photo' },
    before: { kind: 'exposure', exposureMilliEv: 250 }, after: { kind: 'exposure', exposureMilliEv: 500 }, commandCount: 1, changed: true } };
const callbacks = () => ({ onExplain: vi.fn(), onPropose: vi.fn(), onCancel: vi.fn(), onStop: vi.fn() });
describe('Follow This Edit controlled review', () => {
  it('shows exact values and proposes only on an explicit button; typing and Enter do not publish', () => {
    const actions = callbacks(); render(<FollowThisEditReview view={view} {...actions} />);
    expect(screen.getByText(COPY.value(view.example!.before))).toBeTruthy();
    expect(screen.getByText(COPY.value(view.example!.after))).toBeTruthy();
    const field = screen.getByRole('textbox', { name: COPY.explanation });
    fireEvent.change(field, { target: { value: 'Keep this direction' } });
    expect(actions.onExplain).toHaveBeenCalledWith(view.reviewId, 'Keep this direction');
    fireEvent.keyDown(field, { key: 'Enter' }); expect(actions.onPropose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.propose }));
    fireEvent.click(screen.getByRole('button', { name: COPY.propose }));
    expect(actions.onPropose).toHaveBeenCalledTimes(1);
    expect(actions.onPropose).toHaveBeenCalledWith(view.reviewId);
  });
  it('preserves the explanation field and focus through preparation, with a separately explicit Stop', () => {
    const actions = callbacks(), rendered = render(<FollowThisEditReview view={{ ...view, explanation: 'Keep this balance' }} {...actions} />);
    const field = screen.getByRole('textbox'); field.focus();
    rendered.rerender(<FollowThisEditReview view={{ ...view, phase: 'preparing', explanation: 'Keep this balance' }} {...actions} />);
    expect(screen.getByRole('textbox')).toBe(field); expect(document.activeElement).toBe(field);
    fireEvent.click(screen.getByRole('button', { name: COPY.stop })); expect(actions.onStop).toHaveBeenCalledOnce();
    expect(actions.onCancel).not.toHaveBeenCalled();
  });
  it('cannot propose an unsupported or no-change example', () => {
    const actions = callbacks(), rendered = render(<FollowThisEditReview view={{ ...view, phase: 'refused', refusal: { origin: 'demonstration', reason: 'foreign-edit' } }} {...actions} />);
    expect(screen.getByText(FOLLOW_THIS_EDIT_REFUSAL_COPY['foreign-edit'])).toBeTruthy();
    expect(screen.queryByRole('button', { name: COPY.propose })).toBeNull();
    rendered.rerender(<FollowThisEditReview view={{ ...view, example: { ...view.example!, changed: false } }} {...actions} />);
    expect((screen.getByRole('button', { name: COPY.propose }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: COPY.propose })); expect(actions.onPropose).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: COPY.cancel })); expect(actions.onCancel).toHaveBeenCalledOnce();
  });
});
