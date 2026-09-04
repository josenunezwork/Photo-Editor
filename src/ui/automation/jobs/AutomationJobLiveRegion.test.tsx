// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { AutomationJobLiveRegion } from './AutomationJobLiveRegion';

afterEach(cleanup);

const SUMMARY = 'Pixel-check summary: 1 of 4 processed targets lacked one or more checks · 1 had measured findings · 2 had none of these measured findings.';

describe('AutomationJobLiveRegion — CR8 aggregate pixel-check sentence', () => {
  it('speaks the summary only on a terminal transition, decided by the narration gate', () => {
    // Mounting seeds without speaking, so the first render is silent even at a
    // terminal status; the transition into it is what the gate announces.
    const { rerender } = render(
      <AutomationJobLiveRegion
        completed={0}
        criticSummary={SUMMARY}
        jobName="Campaign"
        message="Running. 0 of 4 targets completed."
        status="running"
        total={4}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('');

    // A progress milestone speaks WITHOUT the summary: this component forwards
    // the sentence on every render and the gate withholds it.
    rerender(
      <AutomationJobLiveRegion
        completed={1}
        criticSummary={SUMMARY}
        jobName="Campaign"
        message="Running. 1 of 4 targets completed."
        status="running"
        total={4}
      />,
    );
    expect(screen.getByRole('status').textContent).toBe('Campaign: Running. 1 of 4 targets completed.');

    rerender(
      <AutomationJobLiveRegion
        completed={4}
        criticSummary={SUMMARY}
        jobName="Campaign"
        message="Finished. 4 of 4 targets completed."
        status="succeeded"
        total={4}
      />,
    );
    expect(screen.getByRole('status').textContent)
      .toBe(`Campaign: Finished. 4 of 4 targets completed. ${SUMMARY}`);
  });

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
