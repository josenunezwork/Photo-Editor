import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';

import { describe, expect, it } from 'vitest';

import { AGENT_TOOL_NAMES, type AgentJournalEntryV1 } from './agentRunProtocol';
import {
  AGENT_RUN_ROLLBACK_EXECUTION_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_REFUSAL_COPY,
  AGENT_RUN_ROLLBACK_STAGES,
  AGENT_RUN_ROLLBACK_UNVERIFIED_COPY,
  AGENT_RUN_ROLLBACK_VERSION,
  deriveAgentRunRollbackLedgerV1,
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

  it('accepts the four-mutation budget cap and refuses a fifth entry', () => {
    const four = baseInput(4);
    const atCap = planAgentRunRollbackV1({
      ...four,
      history: { totalDepth: 8, undoableCommandCount: 8, commandsAboveFirstRunMutation: 3 },
    });
    expect(atCap.status).toBe('available');
    const five = baseInput(5);
    expectRefusal(
      planAgentRunRollbackV1({
        ...five,
        history: { totalDepth: 9, undoableCommandCount: 9, commandsAboveFirstRunMutation: 4 },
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
      'src/lib/automation/agent/agentRunRollback.ts',
      'src/lib/automation/agent/agentRunRollback.test.ts',
      'src/ui/automation/runWorkspace/runRollback.ts',
      'src/ui/automation/runWorkspace/runRollback.test.ts',
      'src/ui/automation/runWorkspace/RunRollbackControl.tsx',
      'src/ui/automation/runWorkspace/RunRollbackControl.test.tsx',
      'src/ui/automation/AgentRunWorkspace.tsx',
    ]);
    const referencing = sourceFiles(SRC_ROOT)
      .filter((path) => /agentRunRollback|RunRollbackControl|runWorkspace\/runRollback/.test(readFileSync(path, 'utf8')))
      .map((path) => relative(process.cwd(), path).split(sep).join('/'));
    for (const path of referencing) {
      expect(allowed.has(path), `unexpected rollback reference in ${path}`).toBe(true);
    }
  });

  it('exposes no rollback tool to the provider proposal grammar', () => {
    expect(AGENT_TOOL_NAMES.some((tool) => /rollback/i.test(tool))).toBe(false);
  });

  it('wires the port to the control alone inside the workspace', () => {
    const workspace = readFileSync(
      join(SRC_ROOT, 'ui/automation/AgentRunWorkspace.tsx'),
      'utf8',
    );
    const occurrences = workspace.match(/executeRunRollback/g) ?? [];
    expect(occurrences).toHaveLength(2);
    expect(workspace).toContain('onRollback={executeRunRollback}');
  });
});
