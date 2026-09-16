import { afterEach, describe, expect, it } from 'vitest';

import {
  agentRunFirstPreviewPreparedV1,
  markAgentRunFirstPreviewPreparedV1,
  resetAgentRunPrepareTeachingSessionState,
} from './agentRunPrepareTeaching';

/*
 * SHAPE2 lane C (2026-09-16). The flag itself is unchanged; the two accessors
 * are new, because a module-scope `let` cannot be read or written from the
 * workspace once it lives here. What has to stay true is the one-way latch the
 * teaching note depends on: it is shown until the session's first preparation
 * and never again, and only the test-only reset can put it back.
 */
afterEach(resetAgentRunPrepareTeachingSessionState);

describe('the Prepare Exact Preview teaching note session flag', () => {
  it('starts unprepared, latches on the first preparation, and stays latched', () => {
    expect(agentRunFirstPreviewPreparedV1()).toBe(false);
    markAgentRunFirstPreviewPreparedV1();
    expect(agentRunFirstPreviewPreparedV1()).toBe(true);
    markAgentRunFirstPreviewPreparedV1();
    expect(agentRunFirstPreviewPreparedV1()).toBe(true);
  });

  it('is put back only by the test-only reset', () => {
    markAgentRunFirstPreviewPreparedV1();
    resetAgentRunPrepareTeachingSessionState();
    expect(agentRunFirstPreviewPreparedV1()).toBe(false);
  });
});
