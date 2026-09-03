import { describe, expect, it } from 'vitest';

import {
  agentRunStageNeedsCloseGuard,
  type AgentRunStage,
} from './types';

describe('agentRunStageNeedsCloseGuard', () => {
  it('guards every nonterminal stage and only terminal stages', () => {
    const guarded: readonly AgentRunStage[] = [
      'preparing-preview',
      'awaiting-consent',
      'requesting',
      'executing',
      'paused',
    ];
    const terminal: readonly AgentRunStage[] = ['idle', 'finished', 'stopped'];

    for (const stage of guarded) {
      expect(agentRunStageNeedsCloseGuard(stage), stage).toBe(true);
    }
    for (const stage of terminal) {
      expect(agentRunStageNeedsCloseGuard(stage), stage).toBe(false);
    }
  });
});
