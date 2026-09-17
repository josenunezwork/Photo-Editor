import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_TOOL_NAMES, type AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_STAGES,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  AGENT_RUN_ROLLBACK_VERSION,
  deriveAgentRunRollbackLedgerV1,
  planAgentRunRewindV1,
  planAgentRunRollbackV1,
  settleAgentRunRollbackOutcomeV1,
  type AgentRunRollbackInputV1,
  type AgentRunRollbackMutationV1,
  type AgentRunRollbackPlanV1,
  type AgentRunRollbackRefusalCodeV1,
} from './agentRunRollback';

/** Widening seam for the never-throws contract on type-lying inputs. */
const planFromUnknown = planAgentRunRollbackV1 as (value: unknown) => AgentRunRollbackPlanV1;

function mutation(index: number, revisionBefore: number): AgentRunRollbackMutationV1 {
  return {
    actionId: `action-${index}`,
    revisionBefore,
    revisionAfter: revisionBefore + 1,
    tool: 'gimpshop.add_adjustment',
    sideEffect: 'mutation',
  };
}

function baseInput(count = 3): AgentRunRollbackInputV1 {
  const ledger: AgentRunRollbackMutationV1[] = [];
  let revision = 5;
  for (let index = 0; index < count; index += 1) {
    ledger.push(mutation(index, revision));
    revision += 1;
  }
  return {
    ledger,
    run: {
      fence: { documentId: 'doc-1', epoch: 7, generation: 3 },
      firstMutationActionId: 'action-0',
      lastMutationActionId: `action-${count - 1}`,
    },
    current: {
      fence: { documentId: 'doc-1', epoch: 7, generation: 3 },
      revision,
    },
    runStage: 'finished',
    history: {
      totalDepth: 6,
      undoableCommandCount: 6,
      commandsAboveFirstRunMutation: count - 1,
    },
  };
}

function expectRefusal(
  plan: AgentRunRollbackPlanV1,
  reason: AgentRunRollbackRefusalCodeV1,
): void {
  expect(plan).toEqual({ status: 'unavailable', reason });
}

describe('planAgentRunRollbackV1', () => {
  it('plans an exact whole-run rollback for a proven contiguous terminal run', () => {
    const plan = planAgentRunRollbackV1(baseInput());
    expect(plan).toEqual({
      status: 'available',
      undoSteps: 3,
      fromRevision: 8,
      toRevision: 5,
      mutationCount: 3,
      actionIds: ['action-0', 'action-1', 'action-2'],
    });
  });

  it('is deterministic and returns frozen plans', () => {
    const first = planAgentRunRollbackV1(baseInput());
    const second = planAgentRunRollbackV1(baseInput());
    expect(first).toEqual(second);
    expect(Object.isFrozen(first)).toBe(true);
    if (first.status !== 'available') throw new Error('expected available');
    expect(Object.isFrozen(first.actionIds)).toBe(true);
    expect(Object.isFrozen(planAgentRunRollbackV1({ ...baseInput(), run: null }))).toBe(true);
  });

  it('accepts a single-mutation run with nothing stacked above it', () => {
    const input = baseInput(1);
    const plan = planAgentRunRollbackV1({
      ...input,
      history: { totalDepth: 4, undoableCommandCount: 4, commandsAboveFirstRunMutation: 0 },
    });
    expect(plan).toEqual({
      status: 'available',
      undoSteps: 1,
      fromRevision: 6,
      toRevision: 5,
      mutationCount: 1,
      actionIds: ['action-0'],
    });
  });

  it('accepts the plan-ceiling mutation budget and refuses one past it', () => {
    // ADR 0022: the wire mutation ceiling is 8 (reachable via an approved plan).
    const eight = baseInput(8);
    const atCap = planAgentRunRollbackV1({
      ...eight,
      history: { totalDepth: 12, undoableCommandCount: 12, commandsAboveFirstRunMutation: 7 },
    });
    expect(atCap.status).toBe('available');
    const nine = baseInput(9);
    expectRefusal(
      planAgentRunRollbackV1({
        ...nine,
        history: { totalDepth: 13, undoableCommandCount: 13, commandsAboveFirstRunMutation: 8 },
      }),
      'ledger-malformed',
    );
  });

  it('refuses an empty proven ledger', () => {
    const input = baseInput(0);
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        run: {
          fence: { documentId: 'doc-1', epoch: 7, generation: 3 },
          firstMutationActionId: 'action-0',
          lastMutationActionId: 'action-0',
        },
        current: { ...input.current, revision: 5 },
      }),
      'no-proven-mutations',
    );
  });

  it('refuses a non-adjacent revision chain', () => {
    const input = baseInput();
    const ledger = [...input.ledger];
    ledger[1] = { ...ledger[1]!, revisionBefore: 7, revisionAfter: 8 };
    ledger[2] = { ...ledger[2]!, revisionBefore: 8, revisionAfter: 9 };
    expectRefusal(
      planAgentRunRollbackV1({ ...input, ledger, current: { ...input.current, revision: 9 } }),
      'journal-not-contiguous',
    );
  });

  it('refuses a mutation that claims more or less than exactly one revision', () => {
    const input = baseInput(1);
    const ledger = [{ ...input.ledger[0]!, revisionAfter: 7 }];
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        ledger,
        run: input.run,
        current: { ...input.current, revision: 7 },
        history: { totalDepth: 4, undoableCommandCount: 4, commandsAboveFirstRunMutation: 0 },
      }),
      'journal-not-contiguous',
    );
  });

  it('refuses any run that used the in-run revert tool', () => {
    const input = baseInput(2);
    const ledger = [
      input.ledger[0]!,
      { ...input.ledger[1]!, tool: 'gimpshop.revert_last_agent_change' },
    ];
    expectRefusal(planAgentRunRollbackV1({ ...input, ledger }), 'journal-not-contiguous');
  });

  it('refuses when the run fence was never proven', () => {
    expectRefusal(planAgentRunRollbackV1({ ...baseInput(), run: null }), 'run-fence-unproven');
  });

  it('refuses a fence anchored to a different first or last mutation', () => {
    const input = baseInput();
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        run: { ...input.run!, firstMutationActionId: 'action-evicted' },
      }),
      'journal-not-contiguous',
    );
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        run: { ...input.run!, lastMutationActionId: 'action-later' },
      }),
      'journal-not-contiguous',
    );
  });

  it('refuses every non-terminal stage and accepts both terminal stages', () => {
    for (const stage of AGENT_RUN_ROLLBACK_STAGES) {
      const plan = planAgentRunRollbackV1({ ...baseInput(), runStage: stage });
      if (stage === 'finished' || stage === 'stopped') {
        expect(plan.status).toBe('available');
      } else {
        expectRefusal(plan, 'run-not-terminal');
      }
    }
  });

  it('refuses a changed document identity', () => {
    const input = baseInput();
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        current: { ...input.current, fence: { ...input.current.fence, documentId: 'doc-2' } },
      }),
      'document-identity-changed',
    );
  });

  it('refuses unless the current revision exactly equals the last proven revisionAfter', () => {
    const input = baseInput();
    expectRefusal(
      planAgentRunRollbackV1({ ...input, current: { ...input.current, revision: 9 } }),
      'revision-mismatch',
    );
    expectRefusal(
      planAgentRunRollbackV1({ ...input, current: { ...input.current, revision: 7 } }),
      'revision-mismatch',
    );
  });

  it('refuses history that no longer holds every run command', () => {
    const input = baseInput();
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        history: { totalDepth: 2, undoableCommandCount: 2, commandsAboveFirstRunMutation: 1 },
      }),
      'history-shallower-than-run',
    );
    // A trim below the run reads as a negative commands-above count.
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        history: { totalDepth: 6, undoableCommandCount: 6, commandsAboveFirstRunMutation: 1 },
      }),
      'history-shallower-than-run',
    );
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        history: { totalDepth: 6, undoableCommandCount: 6, commandsAboveFirstRunMutation: -2 },
      }),
      'history-shallower-than-run',
    );
    // An incoherent count claiming the first mutation sits below the stack.
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        history: { totalDepth: 6, undoableCommandCount: 6, commandsAboveFirstRunMutation: 6 },
      }),
      'history-shallower-than-run',
    );
  });

  it('refuses foreign commands committed after the run (the load-bearing refusal)', () => {
    const input = baseInput();
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        history: { totalDepth: 7, undoableCommandCount: 7, commandsAboveFirstRunMutation: 3 },
      }),
      'foreign-commands-after-run',
    );
  });

  it('refuses a moved document epoch or generation', () => {
    const input = baseInput();
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        current: { ...input.current, fence: { ...input.current.fence, epoch: 9 } },
      }),
      'document-epoch-changed',
    );
    expectRefusal(
      planAgentRunRollbackV1({
        ...input,
        current: { ...input.current, fence: { ...input.current.fence, generation: 4 } },
      }),
      'document-generation-changed',
    );
  });

  it('never throws: structural garbage of every kind reads as ledger-malformed', () => {
    const garbage: readonly unknown[] = [
      null,
      undefined,
      42,
      'rollback',
      [],
      {},
      { ...baseInput(), extra: true },
      { ...baseInput(), ledger: 'not-an-array' },
      { ...baseInput(), ledger: [{ ...mutation(0, 5), sideEffect: 'none' }] },
      { ...baseInput(), ledger: [{ ...mutation(0, 5), tool: 'gimpshop.unknown_tool' }] },
      { ...baseInput(), ledger: [{ ...mutation(0, 5), actionId: 'bad id with spaces' }] },
      { ...baseInput(), ledger: [{ ...mutation(0, 5), revisionBefore: 1.5 }] },
      { ...baseInput(), ledger: [{ ...mutation(0, 5), revisionAfter: -1 }] },
      { ...baseInput(), ledger: [mutation(0, 5), mutation(0, 6)] },
      { ...baseInput(), runStage: 'unknown-stage' },
      { ...baseInput(), current: { fence: { documentId: 'doc-1', epoch: -1, generation: 0 }, revision: 8 } },
      { ...baseInput(), history: { totalDepth: 2, undoableCommandCount: 6, commandsAboveFirstRunMutation: 2 } },
      { ...baseInput(), history: { totalDepth: Number.NaN, undoableCommandCount: 6, commandsAboveFirstRunMutation: 2 } },
      { ...baseInput(), run: { fence: { documentId: '', epoch: 0, generation: 0 }, firstMutationActionId: 'action-0', lastMutationActionId: 'action-2' } },
    ];
    for (const value of garbage) {
      expect(planFromUnknown(value)).toEqual({ status: 'unavailable', reason: 'ledger-malformed' });
    }
  });

  it('keeps duplicate action ids out of a plan', () => {
    const input = baseInput(2);
    const ledger = [input.ledger[0]!, { ...input.ledger[1]!, actionId: 'action-0' }];
    expectRefusal(planAgentRunRollbackV1({ ...input, ledger }), 'ledger-malformed');
  });
});

// IMP18 lane D — step-level rewind. Checkpoint `i` is "the document after the
// first `i` proven mutations"; checkpoint 0 is the whole-run rollback.
describe('planAgentRunRewindV1', () => {
  const rewindFromUnknown = planAgentRunRewindV1 as (
    value: unknown,
    index: unknown,
  ) => AgentRunRollbackPlanV1;

  it('is the same code path as the whole-run rollback at checkpoint 0', () => {
    for (const count of [1, 2, 3, 4]) {
      const input = baseInput(count);
      expect(planAgentRunRewindV1(input, 0)).toEqual(planAgentRunRollbackV1(input));
    }
  });

  it('produces byte-identical output to the pre-lane whole-run plan at checkpoint 0', () => {
    // The IMP15 lane A plan for `baseInput()`, transcribed literally.
    expect(planAgentRunRewindV1(baseInput(), 0)).toEqual({
      status: 'available',
      undoSteps: 3,
      fromRevision: 8,
      toRevision: 5,
      mutationCount: 3,
      actionIds: ['action-0', 'action-1', 'action-2'],
    });
  });

  it('plans every intermediate checkpoint of a four-mutation run', () => {
    const input = {
      ...baseInput(4),
      history: { totalDepth: 8, undoableCommandCount: 8, commandsAboveFirstRunMutation: 3 },
    };
    // Ledger revisions: 5→6, 6→7, 7→8, 8→9.
    expect(planAgentRunRewindV1(input, 1)).toEqual({
      status: 'available',
      undoSteps: 3,
      fromRevision: 9,
      toRevision: 6,
      mutationCount: 3,
      actionIds: ['action-1', 'action-2', 'action-3'],
    });
    expect(planAgentRunRewindV1(input, 2)).toEqual({
      status: 'available',
      undoSteps: 2,
      fromRevision: 9,
      toRevision: 7,
      mutationCount: 2,
      actionIds: ['action-2', 'action-3'],
    });
    expect(planAgentRunRewindV1(input, 3)).toEqual({
      status: 'available',
      undoSteps: 1,
      fromRevision: 9,
      toRevision: 8,
      mutationCount: 1,
      actionIds: ['action-3'],
    });
  });

  it('offers at most five checkpoints for the four-mutation budget cap', () => {
    const input = {
      ...baseInput(4),
      history: { totalDepth: 8, undoableCommandCount: 8, commandsAboveFirstRunMutation: 3 },
    };
    const planned = [0, 1, 2, 3, 4].map((index) => planAgentRunRewindV1(input, index));
    expect(planned.filter((plan) => plan.status === 'available')).toHaveLength(4);
    expectRefusal(planned[4]!, 'rewind-target-is-current');
    expectRefusal(planAgentRunRewindV1(input, 5), 'checkpoint-index-out-of-range');
  });

  it('refuses the current state rather than planning a zero-step no-op', () => {
    expectRefusal(planAgentRunRewindV1(baseInput(3), 3), 'rewind-target-is-current');
    expectRefusal(planAgentRunRewindV1(baseInput(1), 1), 'rewind-target-is-current');
  });

  it('refuses an out-of-range, negative, fractional, or type-lying index', () => {
    const input = baseInput(3);
    expectRefusal(planAgentRunRewindV1(input, 4), 'checkpoint-index-out-of-range');
    expectRefusal(planAgentRunRewindV1(input, -1), 'checkpoint-index-out-of-range');
    expectRefusal(planAgentRunRewindV1(input, 1.5), 'checkpoint-index-out-of-range');
    expectRefusal(planAgentRunRewindV1(input, Number.NaN), 'checkpoint-index-out-of-range');
    for (const lie of ['1', null, undefined, {}, [], true]) {
      expectRefusal(rewindFromUnknown(input, lie), 'checkpoint-index-out-of-range');
    }
  });

  it('keeps the run-level refusals ahead of the index refusals at every index', () => {
    const empty = { ...baseInput(0), run: null };
    for (const index of [0, 1, 2]) {
      expectRefusal(planAgentRunRewindV1(empty, index), 'no-proven-mutations');
    }
    expectRefusal(planAgentRunRewindV1({ ...baseInput(3), runStage: 'executing' }, 2), 'run-not-terminal');
    expectRefusal(planAgentRunRewindV1({ ...baseInput(3), run: null }, 2), 'run-fence-unproven');
  });

  it('counts presses as N-i while foreign commands are still counted against N-1', () => {
    const input = baseInput(3);
    // One human edit committed after the run: the whole offer refuses at EVERY
    // index, partial ones included. A suffix rewind must never eat it.
    const foreign = {
      ...input,
      history: { totalDepth: 7, undoableCommandCount: 7, commandsAboveFirstRunMutation: 3 },
    };
    for (const index of [0, 1, 2]) {
      expectRefusal(planAgentRunRewindV1(foreign, index), 'foreign-commands-after-run');
    }
    // Relaxing the run-own-command check to `N - i` would have made index 2
    // available here; it must not.
    const trimmed = {
      ...input,
      history: { totalDepth: 6, undoableCommandCount: 2, commandsAboveFirstRunMutation: 1 },
    };
    for (const index of [0, 1, 2]) {
      expectRefusal(planAgentRunRewindV1(trimmed, index), 'history-shallower-than-run');
    }
  });

  it('keeps identity and revision fences at every index', () => {
    const input = baseInput(3);
    for (const index of [0, 1, 2]) {
      expectRefusal(
        planAgentRunRewindV1(
          { ...input, current: { ...input.current, fence: { ...input.current.fence, documentId: 'doc-2' } } },
          index,
        ),
        'document-identity-changed',
      );
      expectRefusal(
        planAgentRunRewindV1({ ...input, current: { ...input.current, revision: 9 } }, index),
        'revision-mismatch',
      );
      expectRefusal(
        planAgentRunRewindV1(
          { ...input, current: { ...input.current, fence: { ...input.current.fence, epoch: 8 } } },
          index,
        ),
        'document-epoch-changed',
      );
      expectRefusal(
        planAgentRunRewindV1(
          { ...input, current: { ...input.current, fence: { ...input.current.fence, generation: 4 } } },
          index,
        ),
        'document-generation-changed',
      );
    }
  });

  it('never throws and returns frozen plans for every index', () => {
    expectRefusal(rewindFromUnknown(null, 0), 'ledger-malformed');
    expectRefusal(rewindFromUnknown({ ledger: 'nope' }, 1), 'ledger-malformed');
    const plan = planAgentRunRewindV1(baseInput(3), 2);
    expect(Object.isFrozen(plan)).toBe(true);
    if (plan.status !== 'available') throw new Error('expected available');
    expect(Object.isFrozen(plan.actionIds)).toBe(true);
    expect(planAgentRunRewindV1(baseInput(3), 2)).toEqual(plan);
  });

  it('settles a partial rewind against its own target revision', () => {
    const plan = planAgentRunRewindV1(baseInput(3), 2);
    if (plan.status !== 'available') throw new Error('expected available');
    expect(
      settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken: 1,
        documentId: 'doc-1',
        revision: 7,
        expectedDocumentId: 'doc-1',
      }),
    ).toEqual({ status: 'rolled-back', undoSteps: 1, toRevision: 7 });
    expect(
      settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken: 1,
        documentId: 'doc-1',
        revision: 5,
        expectedDocumentId: 'doc-1',
      }),
    ).toMatchObject({ status: 'rollback-unverified', code: 'revision-not-restored' });
  });
});

describe('rollback copy records', () => {
  it('covers every refusal code exhaustively with non-empty copy', () => {
    const codes: readonly AgentRunRollbackRefusalCodeV1[] = [
      'no-proven-mutations',
      'document-identity-changed',
      'document-epoch-changed',
      'document-generation-changed',
      'revision-mismatch',
      'history-shallower-than-run',
      'foreign-commands-after-run',
      'journal-not-contiguous',
      'run-not-terminal',
      'run-fence-unproven',
      'ledger-malformed',
      // IMP18 lane D — step-level rewind.
      'checkpoint-index-out-of-range',
      'rewind-target-is-current',
      'checkpoint-ledger-foreign-session',
      'checkpoint-ledger-unproven',
    ];
    expect(Object.keys(AGENT_RUN_ROLLBACK_REFUSAL_COPY).sort()).toEqual([...codes].sort());
    for (const code of codes) {
      expect(AGENT_RUN_ROLLBACK_REFUSAL_COPY[code].length).toBeGreaterThan(0);
    }
    expect(Object.keys(AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY).sort()).toEqual(
      [...codes, 'execution-owner-active', 'plan-divergence'].sort(),
    );
    expect(Object.keys(AGENT_RUN_ROLLBACK_UNVERIFIED_COPY).sort()).toEqual(
      ['undo-interrupted', 'document-missing', 'document-identity-changed', 'revision-not-restored'].sort(),
    );
    expect(AGENT_RUN_ROLLBACK_VERSION).toBe('agent-run-rollback-v1');
  });
});

describe('deriveAgentRunRollbackLedgerV1', () => {
  function journalEntry(
    overrides: Partial<AgentJournalEntryV1>,
  ): AgentJournalEntryV1 {
    return {
      turn: 1,
      actionId: 'action-0',
      kind: 'execution',
      tool: 'gimpshop.add_adjustment',
      outcome: 'ok',
      sideEffect: 'mutation',
      revisionBefore: 5,
      revisionAfter: 6,
      summaryCode: 'executed',
      errorCode: null,
      ...overrides,
    };
  }

  it('keeps only proven ok mutations, in journal order, frozen', () => {
    const ledger = deriveAgentRunRollbackLedgerV1([
      journalEntry({ actionId: 'read-1', sideEffect: 'none', tool: 'gimpshop.get_status' }),
      journalEntry({ actionId: 'mutation-1' }),
      journalEntry({ actionId: 'failed-1', outcome: 'failed', revisionBefore: 6, revisionAfter: 6 }),
      journalEntry({ actionId: 'skipped-1', outcome: 'skipped' }),
      journalEntry({ actionId: 'mutation-2', revisionBefore: 6, revisionAfter: 7 }),
    ]);
    expect(ledger.map((entry) => entry.actionId)).toEqual(['mutation-1', 'mutation-2']);
    expect(Object.isFrozen(ledger)).toBe(true);
    expect(ledger.every((entry) => Object.isFrozen(entry))).toBe(true);
  });

  it('retains in-run revert receipts so the planner can refuse them explicitly', () => {
    const ledger = deriveAgentRunRollbackLedgerV1([
      journalEntry({ actionId: 'mutation-1' }),
      journalEntry({
        actionId: 'revert-1',
        tool: 'gimpshop.revert_last_agent_change',
        revisionBefore: 6,
        revisionAfter: 5,
      }),
    ]);
    expect(ledger.map((entry) => entry.tool)).toEqual([
      'gimpshop.add_adjustment',
      'gimpshop.revert_last_agent_change',
    ]);
  });
});

describe('settleAgentRunRollbackOutcomeV1', () => {
  const availablePlan = () => {
    const plan = planAgentRunRollbackV1(baseInput());
    if (plan.status !== 'available') throw new Error('expected available');
    return plan;
  };

  it('proves success only for the exact step count, document, and toRevision', () => {
    const outcome = settleAgentRunRollbackOutcomeV1(availablePlan(), {
      undoStepsTaken: 3,
      documentId: 'doc-1',
      revision: 5,
      expectedDocumentId: 'doc-1',
    });
    expect(outcome).toEqual({ status: 'rolled-back', undoSteps: 3, toRevision: 5 });
    expect(Object.isFrozen(outcome)).toBe(true);
  });

  it('classifies each unverified observation distinctly, never as success', () => {
    const plan = availablePlan();
    expect(
      settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken: 2,
        documentId: 'doc-1',
        revision: 6,
        expectedDocumentId: 'doc-1',
      }),
    ).toEqual({
      status: 'rollback-unverified',
      code: 'undo-interrupted',
      undoStepsTaken: 2,
      observedRevision: 6,
    });
    expect(
      settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken: 3,
        documentId: null,
        revision: null,
        expectedDocumentId: 'doc-1',
      }),
    ).toMatchObject({ status: 'rollback-unverified', code: 'document-missing' });
    expect(
      settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken: 3,
        documentId: 'doc-2',
        revision: 5,
        expectedDocumentId: 'doc-1',
      }),
    ).toMatchObject({
      status: 'rollback-unverified',
      code: 'document-identity-changed',
    });
    expect(
      settleAgentRunRollbackOutcomeV1(plan, {
        undoStepsTaken: 3,
        documentId: 'doc-1',
        revision: 6,
        expectedDocumentId: 'doc-1',
      }),
    ).toMatchObject({
      status: 'rollback-unverified',
      code: 'revision-not-restored',
    });
  });
});

describe('human-gesture isolation', () => {
  const SRC_ROOT = join(process.cwd(), 'src');

  function sourceFiles(root: string): string[] {
    const files: string[] = [];
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      const path = join(root, entry.name);
      if (entry.isDirectory()) files.push(...sourceFiles(path));
      else if (/\.(ts|tsx)$/.test(entry.name)) files.push(path);
    }
    return files;
  }

  it('is referenced only by the workspace anchor and its own lane files', () => {
    const allowed = new Set([
      'src/lib/automation/agent/run/agentRunRollback.ts',
      'src/lib/automation/agent/run/agentRunRollback.test.ts',
      'src/ui/automation/agentRun/run/runRollback.ts',
      'src/ui/automation/agentRun/run/runRollback.test.ts',
      'src/ui/automation/agentRun/run/RunRollbackControl.tsx',
      'src/ui/automation/agentRun/run/RunRollbackControl.test.tsx',
      'src/ui/automation/agentRun/AgentRunWorkspace.tsx',
      // The workspace's own rewind-wiring suite: it renders the workspace and
      // presses the same two human gestures a person would. It adds no port,
      // no export, and no second entry path — it only asserts the one that
      // exists behaves.
      'src/ui/automation/agentRun/AgentRunWorkspace.rewind.test.tsx',
      // IMP30 lane A — the workspace's region-layout suite. It reads
      // AgentRunWorkspace.tsx as *text* to assert which region each control is
      // rendered into; it never imports the module, never mounts it, and holds
      // no port. Naming the two rollback controls is the whole point: it is
      // what pins them to the DECISION region rather than somewhere a person
      // could hit one without meaning to.
      'src/ui/automation/agentRun/AgentRunWorkspace.regions.test.ts',
      // IMP18 lane D — step-level rewind rides the same isolated surface.
      'src/lib/automation/agent/run/agentRunRewindLedger.ts',
      'src/lib/automation/agent/run/agentRunRewindLedger.test.ts',
      // cr4 Half B's live-rewind proof (2026-09-03). The source module names
      // `agentRunRollback.ts` in its header comment only — it imports nothing
      // from the rollback cluster and holds no execution port (the workspace's
      // `onConfirmRewind` seam drives the single port); its test compares its
      // own plan against the human-gesture planner.
      'src/lib/automation/agent/run/agentRunLiveRewind.ts',
      'src/lib/automation/agent/run/agentRunLiveRewind.test.ts',
      'src/ui/automation/agentRun/run/RunCheckpointList.tsx',
      'src/ui/automation/agentRun/run/RunCheckpointList.test.tsx',
      // IMP59 lane R3 — the hook-free Decision-region renderer moved the two
      // existing human-gesture controls out of AgentRunWorkspace.tsx. It owns
      // no port, exports no provider tool, and receives the workspace's one
      // rollback/rewind pair only as explicit props at the original mount.
      'src/ui/automation/agentRun/run/AgentRunDecisionRegion.tsx',
      // IMP61D — the rewind cluster's authorised extraction target. The hook
      // holds the single `executeRunRewind` port definition and its
      // checkpoint-0 adapter after extraction; it owns no second port, exports
      // no provider tool, and the cross-file occurrence sum below keeps
      // proving no second entry path exists in the parent or here. Its
      // sibling test exercises the hook through the same single port.
      'src/ui/automation/agentRun/hooks/useRunRewind.ts',
      'src/ui/automation/agentRun/hooks/useRunRewind.test.ts',
      // The local-only history DB persists the rewind ledger. It imports the
      // codec's TYPE and its opaque-shape guard; it holds no execution port,
      // presses nothing, and cannot reach the workspace's single rewind port.
      'src/lib/automation/agent/run/agentRunHistoryStore.ts',
      'src/lib/automation/agent/run/agentRunHistoryStore.test.ts',
      // AX2 — the Decision region's co-located membership declaration. Like
      // the regions suite above, it reads the region modules as *text* to
      // assert which file owns each mount; it never imports the component,
      // never mounts it, and holds no port. Naming the two rollback controls
      // is the whole point: it is what pins them to the DECISION region
      // rather than somewhere a person could hit one without meaning to.
      'src/ui/automation/agentRun/run/AgentRunDecisionRegion.membership.test.ts',
      // OAS M4 — "reversal on every run". Like the two suites above it reads
      // the region and workspace modules as *text*: it never imports the
      // components, never mounts them, and holds no port. Naming the three
      // reversal controls is the whole point — it is what pins them to ONE
      // mount in the region every run renders, gated on what the run left
      // behind rather than on which rung it declared.
      'src/ui/automation/agentRun/run/agentRunReversal.everyRun.test.ts',
    ]);
    const referencing = sourceFiles(SRC_ROOT)
      .filter((path) =>
        /agentRunRollback|agentRunRewindLedger|RunRollbackControl|RunCheckpointList|agentRun\/run\/runRollback|planAgentRunRewindV1|executeRunRewind/.test(
          readFileSync(path, 'utf8'),
        ),
      )
      .map((path) => relative(process.cwd(), path).split(sep).join('/'));
    for (const path of referencing) {
      expect(allowed.has(path), `unexpected rollback reference in ${path}`).toBe(true);
    }
  });

  it('exposes no rollback tool to the provider proposal grammar', () => {
    expect(AGENT_TOOL_NAMES.some((tool) => /rollback/i.test(tool))).toBe(false);
  });

  // IMP18 lane D — the rewind port is human-gesture-only on the same terms.
  it('exposes no rewind tool to the provider proposal grammar', () => {
    expect(AGENT_TOOL_NAMES.some((tool) => /rewind/i.test(tool))).toBe(false);
  });

  it('wires the port to the control alone inside the workspace', () => {
    // IMP61D: the rewind cluster is authorised to extract into
    // `agentRun/hooks/useRunRewind.ts`, so the counts below are a *sum* over the
    // parent plus that one named module. Retargeting them at a single file
    // would prove only that the names appear somewhere; the exact sum is what
    // keeps a second entry path from reappearing in either file. A missing
    // file contributes zero occurrences, so losing the port anywhere still
    // fails the sum.
    const PORT_UNIVERSE = [
      'ui/automation/agentRun/AgentRunWorkspace.tsx',
      'ui/automation/agentRun/hooks/useRunRewind.ts',
    ];
    const sources = PORT_UNIVERSE.map((path) => {
      try {
        return readFileSync(join(SRC_ROOT, path), 'utf8');
      } catch {
        return '';
      }
    });
    const union = sources.join('\n');
    const workspace = sources[0];
    // One definition, one wiring site — the same meaning the IMP15 lane A
    // count carried. `executeRunRollback` is the checkpoint-0 adapter over the
    // single `executeRunRewind` port, so both keep an exact count, now summed
    // across the port universe.
    const rollbackOccurrences = union.match(/executeRunRollback/g) ?? [];
    expect(rollbackOccurrences).toHaveLength(2);
    // The mounts stay in the parent's JSX wherever the definitions live.
    expect(workspace).toContain('onRollback={executeRunRollback}');
    // Four, with the same meaning: one definition, one checkpoint-0 adapter
    // body plus its dependency entry, and one wiring site. No second entry
    // path into the port exists in either file of the universe.
    const rewindOccurrences = union.match(/executeRunRewind/g) ?? [];
    expect(rewindOccurrences).toHaveLength(4);
    expect(workspace).toContain('onRewind={executeRunRewind}');
    // The checkpoint-0 adapter body lives with the port definition.
    expect(union).toContain('executeRunRewind(plan, 0)');
  });
});
