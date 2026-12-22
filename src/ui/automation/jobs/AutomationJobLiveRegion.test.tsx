// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AutomationJobLiveRegion } from './AutomationJobLiveRegion';

afterEach(cleanup);


describe('AutomationJobLiveRegion — CR8 aggregate pixel-check sentence', () => {

  it('is behaviourally identical for a caller that supplies no summary', () => {
    const { rerender } = render(
      <AutomationJobLiveRegion completed={0} jobName="Campaign" message="Queued." status="queued" total={4} />,
    );
    rerender(
      <AutomationJobLiveRegion
        completed={4}
        jobName="Campaign"
        message="Finished. 4 of 4 targets completed."
        status="succeeded"
        total={4}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Campaign: Finished. 4 of 4 targets completed.');
  });
});
