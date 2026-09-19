// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useEffect } from 'react';

import { PendingDecisionNotice, usePendingDecisionNotice } from './PendingDecisionNotice';
import { useFocusHandoffs } from './focusHandoff';
import { AGENT_RUN_GO_TO_REVIEW_COPY, AGENT_RUN_REVIEW_WAITING_COPY } from './focusNoticeCopy';

afterEach(cleanup);

type Target = 'decision';
const request = Object.freeze({ preventScroll: true, target: 'decision' as const });

function Harness({ decision }: { readonly decision: object | null }) {
  const focus = useFocusHandoffs<Target>((callback) => callback());
  const notice = usePendingDecisionNotice(
    focus,
    decision === null ? null : { key: decision, request },
  );
  const observe = notice.observe;
  useEffect(() => {
    if (decision !== null) {
      observe({ key: decision, request }, focus.resolve(request));
    }
  }, [decision, focus, observe]);
  return (
    <div>
      <textarea aria-label="Goal" />
      <div data-gimpshop-focus-layer="true" data-state="open">
        <button type="button">Nested dialog control</button>
      </div>
      <h2 ref={focus.bind('decision')} tabIndex={-1}>Decision</h2>
      <PendingDecisionNotice onGoToReview={notice.goToReview} waiting={notice.waiting} />
    </div>
  );
}

describe('PendingDecisionNotice', () => {
  it('keeps the typing caret, exposes a route, and the route only focuses the decision', async () => {
    const decision = {};
    const view = render(<Harness decision={null} />);
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    goal.focus();
    view.rerender(<Harness decision={decision} />);

    const notice = await screen.findByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY });
    expect(screen.getByRole('status').textContent).toBe(AGENT_RUN_REVIEW_WAITING_COPY);
    expect(document.activeElement).toBe(goal);
    expect(notice).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: AGENT_RUN_GO_TO_REVIEW_COPY }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Decision' }));
    expect(screen.queryByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY })).toBeNull();
  });

  it('does not pull focus through an open nested modal', async () => {
    const decision = {};
    const view = render(<Harness decision={null} />);
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    goal.focus();
    view.rerender(<Harness decision={decision} />);
    await screen.findByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY });

    const modalControl = screen.getByRole('button', { name: 'Nested dialog control' });
    modalControl.focus();
    fireEvent.click(screen.getByRole('button', { name: AGENT_RUN_GO_TO_REVIEW_COPY }));
    expect(document.activeElement).toBe(modalControl);
    expect(screen.getByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY })).not.toBeNull();
  });

  it('clears a stale notice when the decision resolves and has no unmount callback to publish', async () => {
    const decision = {};
    const view = render(<Harness decision={null} />);
    const goal = screen.getByRole('textbox', { name: 'Goal' });
    goal.focus();
    view.rerender(<Harness decision={decision} />);
    await screen.findByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY });
    view.rerender(<Harness decision={null} />);
    await waitFor(() => {
      expect(screen.queryByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY })).toBeNull();
    });
    view.unmount();
  });

  it('retains a route when the review first arrives behind a nested dialog', async () => {
    const view = render(<Harness decision={null} />);
    const modalControl = screen.getByRole('button', { name: 'Nested dialog control' });
    modalControl.focus();
    view.rerender(<Harness decision={{}} />);
    await screen.findByRole('region', { name: AGENT_RUN_REVIEW_WAITING_COPY });
    expect(document.activeElement).toBe(modalControl);
    screen.getByRole('textbox', { name: 'Goal' }).focus();
    fireEvent.click(screen.getByRole('button', { name: AGENT_RUN_GO_TO_REVIEW_COPY }));
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Decision' }));
  });
});
