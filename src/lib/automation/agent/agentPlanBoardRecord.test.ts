import { describe, expect, it } from 'vitest';

import {
  AGENT_PLAN_BOARD_RECORD_V1,
  agentPlanBoardRecordV1,
  parseAgentPlanBoardRecordV1,
  type AgentPlanBoardRecordV1,
} from './agentPlanBoardRecord';
import { MAX_AGENT_PLAN_SCORECARD_ROWS, type AgentPlanScorecardV1 } from './agentPlanScorecard';

function scorecard(overrides: Partial<AgentPlanScorecardV1> = {}): AgentPlanScorecardV1 {
  return Object.freeze({
    version: 'agent-plan-scorecard-v1' as const,
    rows: Object.freeze([]),
    heldCount: 3,
    missedCount: 1,
    unmeasuredCount: 1,
    ...overrides,
  });
}

function validPayload(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    version: AGENT_PLAN_BOARD_RECORD_V1,
    heldCount: 3,
    missedCount: 1,
    unmeasuredCount: 1,
    revoked: true,
    ...overrides,
  };
}

describe('agentPlanBoardRecordV1', () => {
  it('projects the scorecard counts verbatim, with no per-row transcript', () => {
    const record = agentPlanBoardRecordV1(scorecard(), true);
    expect(record).toEqual({
      version: AGENT_PLAN_BOARD_RECORD_V1,
      heldCount: 3,
      missedCount: 1,
      unmeasuredCount: 1,
      revoked: true,
    });
    expect(Object.keys(record)).toEqual(['version', 'heldCount', 'missedCount', 'unmeasuredCount', 'revoked']);
    expect(Object.isFrozen(record)).toBe(true);
  });

  it('carries revoked false when no revocation fired', () => {
    const record = agentPlanBoardRecordV1(scorecard({ missedCount: 0, heldCount: 4, unmeasuredCount: 0 }), false);
    expect(record.revoked).toBe(false);
    expect(record.missedCount).toBe(0);
  });
});

describe('parseAgentPlanBoardRecordV1', () => {
  it('round-trips a valid record', () => {
    const record = agentPlanBoardRecordV1(scorecard(), true);
    const parsed = parseAgentPlanBoardRecordV1(record);
    expect(parsed).toEqual(record);
  });

  it('accepts a record whose three counts sum to exactly the row cap', () => {
    const payload = validPayload({ heldCount: MAX_AGENT_PLAN_SCORECARD_ROWS, missedCount: 0, unmeasuredCount: 0 });
    expect(parseAgentPlanBoardRecordV1(payload)).not.toBeNull();
  });

  it.each<[string, unknown]>([
    ['non-object', 'nope'],
    ['null', null],
    ['array', [validPayload()]],
    ['wrong version', validPayload({ version: 'agent-plan-board-record-v0' })],
    ['missing version', (() => { const { version: _v, ...rest } = validPayload(); return rest; })()],
    ['extra own key', { ...validPayload(), extra: 1 }],
    ['non-integer heldCount', validPayload({ heldCount: 1.5 })],
    ['negative missedCount', validPayload({ missedCount: -1 })],
    ['string unmeasuredCount', validPayload({ unmeasuredCount: '1' })],
    ['NaN heldCount', validPayload({ heldCount: Number.NaN })],
    ['non-boolean revoked', validPayload({ revoked: 'true' })],
    ['counts exceed the row cap', validPayload({ heldCount: MAX_AGENT_PLAN_SCORECARD_ROWS, missedCount: 1, unmeasuredCount: 0 })],
  ])('refuses rather than repairs: %s', (_label, value) => {
    expect(parseAgentPlanBoardRecordV1(value)).toBeNull();
  });

  it('never returns a repaired record — a malformed count is refused, never clamped', () => {
    // This is the invariant M7 mutates: clamping instead of refusing would
    // make this assertion pass with a non-null, silently-repaired record.
    const outOfRange: AgentPlanBoardRecordV1 | null = parseAgentPlanBoardRecordV1(
      validPayload({ heldCount: MAX_AGENT_PLAN_SCORECARD_ROWS + 1, missedCount: 0, unmeasuredCount: 0 }),
    );
    expect(outOfRange).toBeNull();
  });
});
