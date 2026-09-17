import { describe, expect, it } from 'vitest';

import {
  PRIMARY_ACTION_OWNERS,
  expectOwnedMounts,
  sourceFor,
} from '@/test/agentRunRegionMembership';

/*
 * AX2 — the Intake region's membership, declared beside the region it
 * describes. A lane adding a mount to Intake edits the region module and
 * this file, and no other region's lane. The shared scanner asserts each
 * marker's owner set over the extracted Agent Run + parent universe, so
 * co-location narrows who edits the declaration, never what the guard sees.
 */
const REGION = 'agentRun/run/AgentRunIntakeRegion.tsx';

describe('agent intake region membership', () => {
  it('keeps asking and arming mounts in the intake module', () => {
    expectOwnedMounts(REGION, [
      '<GoalComposer',
      { needle: 'data-agent-run-primary-action', owners: PRIMARY_ACTION_OWNERS },
      '<AgentRunSourceSelector',
      '<GoalComposerHelpers',
    ]);
  });

  it('keeps the current next action immediately ahead of optional run setup', () => {
    const intake = sourceFor(REGION);
    const goal = intake.indexOf('<GoalComposer');
    const primary = intake.indexOf('data-agent-run-primary-action');
    // OAS M6 — the Plan Mode checkbox is gone (it is a position of the pace,
    // inside the composer); the run source is the first optional setup mount.
    const runSource = intake.indexOf('<AgentRunSourceSelector');
    const between = intake.slice(goal, primary);
    expect(goal).toBeGreaterThan(0);
    expect(goal).toBeLessThan(primary);
    expect(primary).toBeLessThan(runSource);
    expect(between).not.toContain('<AgentRunBudgetHud');
    expect(between).not.toContain('<AgentRunSourceSelector');
    expect(between).not.toContain('{pendingPlanReview ? (');
    expect(between).not.toContain('{pendingProposalReview ? (');
    expect(between).not.toContain('<AgentConversationThread');
    expect(between).not.toContain('<DeferredMilestoneReview');
  });
});
