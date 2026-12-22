import { expect, it } from 'vitest';

import { automationJobControlReturnedText } from './automationJobControlOutcomeCopy';
import type { AutomationJobSavedControlState } from './automationJobControlOutcomes';

const state = (overrides: Partial<AutomationJobSavedControlState>): AutomationJobSavedControlState => ({
  status: 'running', outcomeLabel: 'Running', control: 'none', pinned: false, notBeforeAt: null,
  updatedAt: 1, attentionReviewedAt: null, needsAttention: false, ...overrides,
});
const pause = { kind: 'pause', requested: 'pause' } as const;

it('keeps the unconfirmed pause warning and its Check Saved State instruction', () => {
  expect(automationJobControlReturnedText(pause, state({})))
    .toBe('The returned record does not show a paused state or a pending Pause request. Check Saved State before trying again.');
});
