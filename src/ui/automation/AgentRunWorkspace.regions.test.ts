import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/*
 * IMP30 lane A — the agent column's structure, held as source order.
 *
 * The workspace is one 7,000-line render and every other lane's leaves are
 * mounted from it, so the thing worth protecting is not any single component
 * but *which region each one is rendered into*. A leaf that drifts from
 * DECISION into INTAKE is invisible to every behavioural test — it still
 * renders, still works, and still passes — while quietly putting an approval
 * control above the goal field. Source order is the only place that fact
 * lives, so this is where it is asserted.
 */
const source = readFileSync(
  new URL('./AgentRunWorkspace.tsx', import.meta.url),
  'utf8',
);

const at = (needle: string): number => {
  const index = source.indexOf(needle);
  expect(index, `expected to find ${needle}`).toBeGreaterThan(0);
  return index;
};

const INTAKE = at('<AgentRunRegion\n            region="intake"');
const STREAM = at('<AgentRunRegion\n            region="stream"');
const DECISION = at('<AgentRunRegion\n            region="decision"');

describe('agent column regions', () => {
  it('stacks exactly three regions, in intake / stream / decision order', () => {
    expect(source.match(/<AgentRunRegion\b/gu)?.length).toBe(3);
    expect(INTAKE).toBeLessThan(STREAM);
    expect(STREAM).toBeLessThan(DECISION);
  });

  it('puts asking, arming, and the primary action in INTAKE', () => {
    for (const needle of [
      '<GoalComposer',
      '<PlanModeToggle',
      'data-agent-run-primary-action',
      '<AgentRunSourceSelector',
      '<GoalComposerHelpers',
    ]) {
      const index = at(needle);
      expect(index, needle).toBeGreaterThan(INTAKE);
      expect(index, needle).toBeLessThan(STREAM);
    }
  });

  it('keeps the current next action immediately ahead of optional run setup', () => {
    // The browser canary asserts at 390 x 720 that the goal and the current
    // next action reach the first screen together. Everything that used to be
    // interleaved between them — plan/proposal review, the result
    // conversation, deferred milestones — is in DECISION now, below.
    const goal = at('<GoalComposer');
    const primary = at('data-agent-run-primary-action');
    const planMode = at('<PlanModeToggle');
    const between = source.slice(goal, primary);
    expect(goal).toBeLessThan(primary);
    expect(primary).toBeLessThan(planMode);
    expect(between).not.toContain('<AgentRunBudgetHud');
    expect(between).not.toContain('<PlanModeToggle');
    expect(between).not.toContain('{pendingPlanReview ? (');
    expect(between).not.toContain('{pendingProposalReview ? (');
    expect(between).not.toContain('<AgentConversationThread');
    expect(between).not.toContain('<DeferredMilestoneReview');
  });

  it('puts progress, the exact preview, and the live account in STREAM', () => {
    for (const needle of [
      '<AgentRunBudgetHud',
      'id="agent-run-connection-status"',
      '<AgentRunStatusPanel',
    ]) {
      const index = at(needle);
      expect(index, needle).toBeGreaterThan(STREAM);
      expect(index, needle).toBeLessThan(DECISION);
    }
  });

  it('puts approval, repair, and reversal in DECISION', () => {
    for (const needle of [
      '{pendingPlanReview ? (',
      '{pendingProposalReview ? (',
      '<AgentConversationThread',
      '<DeferredMilestoneReview',
      '<AgentRepairOfferCard',
      '<RunRollbackControl',
      '<RunCheckpointList',
      '<SaveRunAsProcedure',
    ]) {
      expect(at(needle), needle).toBeGreaterThan(DECISION);
    }
  });

  it('sends both ledger surfaces — the receipt and the history — to the drawer', () => {
    expect(source.match(/<AgentRunLedgerRegion>/gu)?.length).toBe(2);
    const receipt = at('<RunReceiptTail');
    const history = at('<RunHistoryDisclosure');
    const firstLedger = at('<AgentRunLedgerRegion>');
    const secondLedger = source.indexOf('<AgentRunLedgerRegion>', firstLedger + 1);

    expect(receipt).toBeGreaterThan(firstLedger);
    expect(history).toBeGreaterThan(secondLedger);
  });

  it('keeps the workspace root as an automation keymap boundary', () => {
    // `isAutomationWorkspaceTarget` (src/lib/keymap.ts) is what makes the
    // editor's global keymap yield the whole event to agent UI. Lose this
    // attribute and a bare letter typed into #agent-run-goal switches the
    // active editor tool. No render test catches it — only real input does.
    expect(source).toContain('data-automation-workspace-host="true"');
  });

  it('frames itself flush inside the dedicated workspace and boxed everywhere else', () => {
    // The historical inset card exists because the workspace used to live in
    // another panel's body. Inside its own full-height column that border
    // would be a second rule drawn just inside the column's own.
    // Quote-agnostic on purpose: IMP56's lint tier renormalised this file to single quotes, and a
    // literal double-quoted snippet would fail on style alone while the framing was still correct.
    expect(source).toMatch(/presentation = ["']boxed["']/u);
    expect(source).toMatch(
      /presentation === ["']workspace["']\n {10}\? ["']min-w-0 w-full overflow-hidden bg-panel["']/u,
    );
    expect(source).toContain('data-agent-run-presentation={presentation}');
  });
});
