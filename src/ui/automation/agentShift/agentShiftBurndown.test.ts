import { describe, expect, it } from 'vitest';

import type { AgentShiftSnapshotV1 } from '@/lib/automation/project/jobs/shiftWindow';

import { agentShiftBurndownV1 } from './agentShiftBurndown';

const open: AgentShiftSnapshotV1 = {
  id: 1,
  state: 'open',
  reason: null,
  openedAt: 1_000,
  endsAt: 8_000,
  maxItems: 10,
  maxConsecutiveFailures: 3,
  completed: 4,
  parked: 2,
  failed: 1,
  consecutiveFailures: 0,
};

describe('agent shift burndown', () => {
  it('projects only shift counts, an absolute end time, and a not-before floor', () => {
    expect(agentShiftBurndownV1(open, 7_000, (time) => `T${time}`)).toEqual({
      completed: '4 / 10',
      parked: '2',
      failed: '1',
      window: 'Ends at T8000',
      nextStart: 'Next scheduled job starts no earlier than T7000.',
    });
  });

  it('uses a closed reason without promising another start', () => {
    expect(agentShiftBurndownV1(
      { ...open, state: 'closed', reason: 'failures' },
      null,
      () => 'unused',
    )).toMatchObject({
      window: 'Failure ceiling reached',
      nextStart: null,
    });
  });
});
