// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { ProjectTargetCriteriaPlanningResult } from '@/lib/automation/project/projectTargetCriteriaPlanningContract';

import {
  ProjectTargetCriteriaPlanner,
  type ProjectTargetCriteriaPlannerProps,
  type ProjectTargetCriteriaPlannerRequest,
} from '@/ui/automation/projectMission/ProjectTargetCriteriaPlanner';
afterEach(() => {
  cleanup();
});

describe('QR1a runtime hook firing discipline', () => {
  it('keeps a target-rule request live across same-key rerenders and aborts it once on key change', async () => {
    const user = userEvent.setup();
    const requestSignals: AbortSignal[] = [];
    const pendingRequest = new Promise<ProjectTargetCriteriaPlanningResult>(
      () => undefined,
    );
    const requestCriteriaCall = vi.fn();
    const requestCriteria: ProjectTargetCriteriaPlannerRequest = (
      request,
      options,
    ) => {
      requestCriteriaCall(request, options);
      requestSignals.push(options.signal);
      return pendingRequest;
    };
    const onPlanningChange = vi.fn();
    const stableProps: ProjectTargetCriteriaPlannerProps = {
      invalidationKey: 'project-v1',
      onApply: vi.fn(),
      onPlanningChange,
      requestCriteria,
    };
    const view = render(createElement(ProjectTargetCriteriaPlanner, stableProps));

    await user.type(screen.getByRole('textbox'), 'picked landscapes');
    await user.click(
      screen.getByRole('checkbox', {
        name: /approve this interpretation attempt/i,
      }),
    );
    await user.click(
      screen.getByRole('button', { name: 'Interpret Local Rule' }),
    );

    await waitFor(() => expect(requestCriteriaCall).toHaveBeenCalledOnce());
    expect(requestSignals[0]?.aborted).toBe(false);

    view.rerender(
      createElement(ProjectTargetCriteriaPlanner, {
        ...stableProps,
        // A parent callback rewrap must not be an invalidation boundary.
        onApply: vi.fn(),
      }),
    );
    expect(requestCriteriaCall).toHaveBeenCalledOnce();
    expect(requestSignals[0]?.aborted).toBe(false);

    view.rerender(
      createElement(ProjectTargetCriteriaPlanner, {
        ...stableProps,
        invalidationKey: 'project-v2',
      }),
    );

    await waitFor(() => expect(requestSignals[0]?.aborted).toBe(true));
    expect(requestCriteriaCall).toHaveBeenCalledOnce();
    expect(
      screen.getByText(/The interpretation attempt was canceled locally/u),
    ).toBeTruthy();
    expect(onPlanningChange).toHaveBeenLastCalledWith(false);
  });

});
