import { describe, expect, it } from 'vitest';

import {
  AGENT_GHOST_MAX_SOURCE_MEGAPIXELS_V1,
  AGENT_GHOST_RENDER_BUDGET_MS_V1,
} from './agentGhostStage';
import {
  AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1,
  AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1,
  AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1,
  agentSpeculativeRenderSettleTooSlowV1,
  agentSpeculativeRenderSourceTooLargeV1,
} from './agentSpeculativeRenderLimits';

describe('agent speculative render limits', () => {
  it('keeps the shipped ghost thresholds as the exact shared numbers', () => {
    expect(AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1).toBe(24);
    expect(AGENT_SPECULATIVE_RENDER_MAX_SOURCE_PIXELS_V1).toBe(24_000_000);
    expect(AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1).toBe(4_000);
  });

  it('re-exports the same values through agentGhostStage so AX29 callers are source-compatible', () => {
    expect(AGENT_GHOST_MAX_SOURCE_MEGAPIXELS_V1).toBe(AGENT_SPECULATIVE_RENDER_MAX_SOURCE_MEGAPIXELS_V1);
    expect(AGENT_GHOST_RENDER_BUDGET_MS_V1).toBe(AGENT_SPECULATIVE_RENDER_BUDGET_MS_V1);
  });

  it('admits exactly 24 MP and refuses one pixel more', () => {
    // 6,000 × 4,000 = 24,000,000 — the shipped browser measurement.
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: 6_000, height: 4_000 })).toBe(false);
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: 6_001, height: 4_000 })).toBe(true);
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: 24_000_001, height: 1 })).toBe(true);
  });

  it('treats an absent or unmeasurable source as too large rather than as a pass', () => {
    expect(agentSpeculativeRenderSourceTooLargeV1(null)).toBe(true);
    expect(agentSpeculativeRenderSourceTooLargeV1(undefined)).toBe(true);
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: Number.NaN, height: 10 })).toBe(true);
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: 10, height: Number.POSITIVE_INFINITY })).toBe(true);
  });

  it('admits exactly 4,000 ms and refuses 4,001 ms', () => {
    expect(agentSpeculativeRenderSettleTooSlowV1(0)).toBe(false);
    expect(agentSpeculativeRenderSettleTooSlowV1(4_000)).toBe(false);
    expect(agentSpeculativeRenderSettleTooSlowV1(4_001)).toBe(true);
  });

  it('treats an unmeasurable settle as too slow', () => {
    expect(agentSpeculativeRenderSettleTooSlowV1(Number.NaN)).toBe(true);
    expect(agentSpeculativeRenderSettleTooSlowV1(Number.POSITIVE_INFINITY)).toBe(true);
    expect(agentSpeculativeRenderSettleTooSlowV1(-1)).toBe(true);
  });

  it('holds no module state: the predicates are pure over their arguments', () => {
    expect(agentSpeculativeRenderSettleTooSlowV1(9_999)).toBe(true);
    // A prior "slow" answer cannot make a later fast measurement slow: unlike
    // the ghost stage's session fuse, nothing here remembers anything.
    expect(agentSpeculativeRenderSettleTooSlowV1(10)).toBe(false);
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: 30_000, height: 1_000 })).toBe(true);
    expect(agentSpeculativeRenderSourceTooLargeV1({ width: 100, height: 100 })).toBe(false);
  });
});
