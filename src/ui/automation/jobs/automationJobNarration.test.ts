import { describe, expect, it } from 'vitest';

import {
  AUTOMATION_JOB_NARRATION_IDLE_V1,
  AUTOMATION_JOB_PROGRESS_INTERVAL_MS,
  automationJobProgressBp,
  nextAutomationJobNarrationV1,
  type AutomationJobNarrationSnapshotV1,
  type AutomationJobNarrationStateV1,
} from './automationJobNarration';

const BASE: AutomationJobNarrationSnapshotV1 = Object.freeze({
  completed: 0,
  jobName: 'Sunset Batch',
  message: 'Running. 0 of 1,000 targets completed.',
  nowMs: 1_000,
  status: 'running',
  total: 1_000,
});

function snapshot(
  overrides: Partial<AutomationJobNarrationSnapshotV1>,
): AutomationJobNarrationSnapshotV1 {
  return { ...BASE, ...overrides };
}

/** Seeds the gate the way a freshly mounted card does, then returns its token. */
function seeded(
  overrides: Partial<AutomationJobNarrationSnapshotV1> = {},
): AutomationJobNarrationStateV1 {
  const first = nextAutomationJobNarrationV1(
    AUTOMATION_JOB_NARRATION_IDLE_V1,
    snapshot(overrides),
  );
  return first.state;
}

describe('automationJobProgressBp', () => {
  it('reports progress in basis points, clamped to the 0–10,000 range', () => {
    expect(automationJobProgressBp(0, 1_000)).toBe(0);
    expect(automationJobProgressBp(412, 1_000)).toBe(4_120);
    expect(automationJobProgressBp(1_000, 1_000)).toBe(10_000);
    expect(automationJobProgressBp(1_200, 1_000)).toBe(10_000);
    expect(automationJobProgressBp(-5, 1_000)).toBe(0);
  });

  it('treats an empty or malformed total as no progress rather than an error', () => {
    expect(automationJobProgressBp(0, 0)).toBe(0);
    expect(automationJobProgressBp(3, -1)).toBe(0);
    expect(automationJobProgressBp(Number.NaN, 10)).toBe(0);
    expect(automationJobProgressBp(3, Number.POSITIVE_INFINITY)).toBe(0);
  });
});

describe('nextAutomationJobNarrationV1', () => {
  it('seeds without speaking, so opening Jobs on five running batches reads none of them', () => {
    const result = nextAutomationJobNarrationV1(
      AUTOMATION_JOB_NARRATION_IDLE_V1,
      snapshot({ completed: 412, message: 'Running. 412 of 1,000 targets completed.' }),
    );

    expect(result.message).toBeNull();
    expect(result.reason).toBe('seed');
    expect(result.state.status).toBe('running');
    expect(result.state.progressBp).toBe(4_120);
  });

  it('is silent across a burst of completed targets inside one decile', () => {
    // The defect this gate exists for: 60 completed targets used to queue 60
    // announcements. They cross no decile, so they produce none.
    let state = seeded({ completed: 400, nowMs: 0 });
    const spoken: string[] = [];

    for (let completed = 401; completed <= 460; completed += 1) {
      const result = nextAutomationJobNarrationV1(
        state,
        snapshot({
          completed,
          message: `Running. ${completed} of 1,000 targets completed. Active target ${completed + 1}.`,
          nowMs: completed * 1_000,
        }),
      );
      if (result.message !== null) spoken.push(result.message);
      state = result.state;
    }

    expect(spoken).toEqual([]);
  });

  it('announces a status transition immediately and says whose job it is', () => {
    const state = seeded({ completed: 1_000, nowMs: 0 });

    const result = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 1_000,
        message: 'Succeeded. 1,000 of 1,000 targets completed.',
        nowMs: 1_500,
        status: 'succeeded',
      }),
    );

    expect(result.reason).toBe('status');
    expect(result.message).toBe(
      'Sunset Batch: Succeeded. 1,000 of 1,000 targets completed.',
    );
    expect(result.state.status).toBe('succeeded');
  });

  it('announces a failure transition without waiting for the progress interval', () => {
    const state = seeded({ completed: 12, nowMs: 0 });

    const result = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 12,
        message: 'Failed. 12 of 1,000 targets completed.',
        nowMs: 1,
        status: 'failed',
      }),
    );

    expect(result.reason).toBe('status');
    expect(result.message).toBe('Sunset Batch: Failed. 12 of 1,000 targets completed.');
  });

  it('announces the first completed target on its own terms, under a decile', () => {
    const state = seeded({ completed: 0, nowMs: 0 });

    const result = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 1,
        message: 'Running. 1 of 1,000 targets completed. Active target 2.',
        nowMs: 500,
      }),
    );

    expect(result.reason).toBe('first-completion');
    expect(result.message).toBe(
      'Sunset Batch: Running. 1 of 1,000 targets completed. Active target 2.',
    );
  });

  it('stays quiet on a decile crossing that arrives inside the interval', () => {
    const state = seeded({ completed: 100, nowMs: 0 });

    const result = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 250,
        message: 'Running. 250 of 1,000 targets completed. Active target 251.',
        nowMs: AUTOMATION_JOB_PROGRESS_INTERVAL_MS - 1,
      }),
    );

    expect(result.message).toBeNull();
    expect(result.reason).toBeNull();
    // A quiet snapshot must not move the token, or the next crossing would be
    // measured from a moment nothing was said.
    expect(result.state).toBe(state);
  });

  it('announces a decile crossing once the interval has elapsed', () => {
    const state = seeded({ completed: 100, nowMs: 0 });

    const result = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 250,
        message: 'Running. 250 of 1,000 targets completed. Active target 251.',
        nowMs: AUTOMATION_JOB_PROGRESS_INTERVAL_MS,
      }),
    );

    expect(result.reason).toBe('progress');
    expect(result.message).toBe(
      'Sunset Batch: Running. 250 of 1,000 targets completed. Active target 251.',
    );
    expect(result.state.progressBp).toBe(2_500);
    expect(result.state.announcedAtMs).toBe(AUTOMATION_JOB_PROGRESS_INTERVAL_MS);
  });

  it('stays quiet while a long-running job makes no progress, however long it waits', () => {
    const state = seeded({ completed: 300, nowMs: 0 });

    const result = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 300,
        message: 'Running. 300 of 1,000 targets completed. Active target 301.',
        nowMs: AUTOMATION_JOB_PROGRESS_INTERVAL_MS * 50,
      }),
    );

    expect(result.message).toBeNull();
    expect(result.reason).toBeNull();
  });

  it('bounds a 1,000-target batch to ten announcements rather than a thousand', () => {
    let state = seeded({ completed: 0, nowMs: 0 });
    const spoken: string[] = [];

    for (let completed = 1; completed <= 1_000; completed += 1) {
      const result = nextAutomationJobNarrationV1(
        state,
        snapshot({
          completed,
          message: `Running. ${completed} of 1,000 targets completed. Active target ${completed + 1}.`,
          // One target per second. A decile is 100 targets and therefore 100
          // seconds, so the decile is the binding constraint and the 20-second
          // interval never gets a chance to be.
          nowMs: completed * 1_000,
        }),
      );
      if (result.message !== null) spoken.push(result.message);
      state = result.state;
    }

    // The first completed target, then a line every decile measured from it —
    // targets 101, 201, … 901. 1,000 falls 10 basis points short of a further
    // decile above 901 and is left to the status transition to announce.
    expect(spoken).toHaveLength(10);
    expect(spoken[0]).toContain('1 of 1,000 targets completed');
    expect(spoken[1]).toContain('101 of 1,000 targets completed');
    expect(spoken[spoken.length - 1]).toContain('901 of 1,000 targets completed');
  });

  it('narrates only status for a job whose total is unknown', () => {
    let state = seeded({ completed: 0, message: 'Queued.', status: 'queued', total: 0 });

    const quiet = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 0,
        message: 'Queued.',
        nowMs: AUTOMATION_JOB_PROGRESS_INTERVAL_MS * 3,
        status: 'queued',
        total: 0,
      }),
    );
    expect(quiet.message).toBeNull();
    state = quiet.state;

    const spoke = nextAutomationJobNarrationV1(
      state,
      snapshot({
        completed: 0,
        message: 'Running.',
        nowMs: AUTOMATION_JOB_PROGRESS_INTERVAL_MS * 4,
        status: 'running',
        total: 0,
      }),
    );
    expect(spoke.reason).toBe('status');
    expect(spoke.message).toBe('Sunset Batch: Running.');
  });
});

describe('CR8 — the aggregate pixel-check sentence', () => {
  const snapshot = (
    overrides: Partial<Parameters<typeof nextAutomationJobNarrationV1>[1]> = {},
  ): Parameters<typeof nextAutomationJobNarrationV1>[1] => ({
    completed: 4,
    jobName: 'Campaign',
    message: 'Finished. 4 of 4 targets completed.',
    nowMs: 5_000,
    status: 'succeeded',
    total: 4,
    ...overrides,
  });
  const running = Object.freeze({ announcedAtMs: 0, progressBp: 2_500, status: 'running' as const });
  const summary = 'Pixel-check summary: 1 of 4 processed targets lacked one or more checks · 1 had measured findings · 2 had none of these measured findings.';

  it('appends the summary to a terminal status transition, once', () => {
    const spoken = nextAutomationJobNarrationV1(running, snapshot({ criticSummary: summary }));
    expect(spoken.reason).toBe('status');
    expect(spoken.message).toBe(`Campaign: Finished. 4 of 4 targets completed. ${summary}`);
  });

  it('never appends it to a progress tick, a first completion, or a seed', () => {
    const progress = nextAutomationJobNarrationV1(
      Object.freeze({ announcedAtMs: 0, progressBp: 0, status: 'running' as const }),
      snapshot({ status: 'running', message: 'Running. 1 of 4 targets completed.', criticSummary: summary }),
    );
    expect(progress.reason).toBe('first-completion');
    expect(progress.message).toBe('Campaign: Running. 1 of 4 targets completed.');

    const seeded = nextAutomationJobNarrationV1(
      AUTOMATION_JOB_NARRATION_IDLE_V1,
      snapshot({ criticSummary: summary }),
    );
    expect(seeded.message).toBeNull();
  });

  it('never appends it to a non-terminal status transition, and tolerates its absence', () => {
    const paused = nextAutomationJobNarrationV1(
      running,
      snapshot({ status: 'paused', message: 'Paused.', criticSummary: summary }),
    );
    expect(paused.message).toBe('Campaign: Paused.');
    expect(nextAutomationJobNarrationV1(running, snapshot()).message)
      .toBe('Campaign: Finished. 4 of 4 targets completed.');
    expect(nextAutomationJobNarrationV1(running, snapshot({ criticSummary: null })).message)
      .toBe('Campaign: Finished. 4 of 4 targets completed.');
    expect(nextAutomationJobNarrationV1(running, snapshot({ criticSummary: '' })).message)
      .toBe('Campaign: Finished. 4 of 4 targets completed.');
  });
});
