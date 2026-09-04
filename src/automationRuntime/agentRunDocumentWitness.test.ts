import { describe, expect, it } from 'vitest';

import {
  adjacentPlaceDocumentCompositeWitness,
  agentRunDocumentGeneration,
  createAgentInstantVerdictLedgerV1,
  agentRunHistoryCommandId,
  markAgentRunHistoryCommandV1,
  readAgentRunHistoryCommandIdV1,
  readAgentRunHistoryCommandProvenanceV1,
  type AgentRunCommandProvenanceV1,
} from './agentRunDocumentWitness';
import { createBlankDocument } from '@/model/Document';
import { createHistoryState } from '@/state/history';

describe('Agent Run document witnesses', () => {
  it('uses object identity generations, including a revision ABA', () => {
    const first = createBlankDocument(10, 10, 'first');
    const replacement = { ...first };
    expect(agentRunDocumentGeneration(first)).not.toBe(agentRunDocumentGeneration(replacement));
    expect(agentRunDocumentGeneration(first)).toBe(agentRunDocumentGeneration(first));
  });

  it('accepts only the immediately-adjacent Canvas copy command', () => {
    const before = createBlankDocument(10, 10, 'target');
    before.revision = 3;
    const after = { ...before, revision: 4 };
    const previousGeneration = agentRunDocumentGeneration(before);
    const afterGeneration = agentRunDocumentGeneration(after);
    const command = { label: 'Place document composite', do: () => undefined, undo: () => undefined };
    const history = { ...createHistoryState(), undoStack: [command] };
    expect(adjacentPlaceDocumentCompositeWitness({ document: before, generation: previousGeneration, revision: 3 }, { document: after, generation: afterGeneration, revision: 4 }, history)).toMatchObject({ revisionBefore: 3, revisionAfter: 4 });
    expect(adjacentPlaceDocumentCompositeWitness({ document: before, generation: previousGeneration, revision: 3 }, { document: after, generation: afterGeneration, revision: 4 }, { ...history, undoStack: [{ ...command, label: 'Other' }] })).toBeNull();
  });
});

function command(label = 'Brightness'): { label: string; do: () => void; undo: () => void } {
  return { label, do: () => undefined, undo: () => undefined };
}

const PROVENANCE: AgentRunCommandProvenanceV1 = Object.freeze({
  version: 1,
  parentSessionId: 'parent-1',
  childRunId: 'child-1',
  windowIndex: 0,
  actionId: 'action-1',
  checkpointIndex: 0,
  operationClass: 'non-destructive-effects',
  commitWitnessDigest: 'digest-1',
});

describe('CR4 — command provenance is written at the witness boundary, never on read', () => {
  it('reads null for a hand command and does not mint an id for it', () => {
    const hand = command('Brush stroke');
    expect(readAgentRunHistoryCommandProvenanceV1(hand)).toBeNull();
    // The whole reason the read pair exists: the panel must be able to ask
    // about every row without christening the ones it asks about.
    expect(readAgentRunHistoryCommandIdV1(hand)).toBeNull();
  });

  it('reads back exactly what a proven commit marked, frozen', () => {
    const marked = command();
    const id = markAgentRunHistoryCommandV1(marked, PROVENANCE);
    expect(id).toMatch(/^agent-history-\d+$/u);
    expect(readAgentRunHistoryCommandIdV1(marked)).toBe(id);
    const read = readAgentRunHistoryCommandProvenanceV1(marked);
    expect(read).toMatchObject({ actionId: 'action-1', childRunId: 'child-1', operationClass: 'non-destructive-effects' });
    expect(Object.isFrozen(read)).toBe(true);
  });

  it('refuses a conflicting second mark and keeps the first', () => {
    const marked = command();
    markAgentRunHistoryCommandV1(marked, PROVENANCE);
    expect(markAgentRunHistoryCommandV1(marked, { ...PROVENANCE, childRunId: 'child-2' })).toBeNull();
    expect(readAgentRunHistoryCommandProvenanceV1(marked)?.childRunId).toBe('child-1');
  });

  it('accepts an identical re-mark, so a retried publication is not an error', () => {
    const marked = command();
    const first = markAgentRunHistoryCommandV1(marked, PROVENANCE);
    expect(markAgentRunHistoryCommandV1(marked, { ...PROVENANCE })).toBe(first);
  });

  it('refuses malformed provenance rather than storing a partial claim', () => {
    for (const bad of [
      { ...PROVENANCE, parentSessionId: '' },
      { ...PROVENANCE, childRunId: '' },
      { ...PROVENANCE, actionId: '' },
      { ...PROVENANCE, commitWitnessDigest: '' },
      { ...PROVENANCE, windowIndex: -1 },
      { ...PROVENANCE, checkpointIndex: 1.5 },
      { ...PROVENANCE, operationClass: 'file-export' as AgentRunCommandProvenanceV1['operationClass'] },
      { ...PROVENANCE, version: 2 as AgentRunCommandProvenanceV1['version'] },
    ]) {
      const target = command();
      expect(markAgentRunHistoryCommandV1(target, bad)).toBeNull();
      expect(readAgentRunHistoryCommandProvenanceV1(target)).toBeNull();
    }
  });

  it('does not let the id mint confer provenance', () => {
    const hand = command('Brush stroke');
    // `agentRunHistoryCommandId` hands the agent-history spelling to anything.
    expect(agentRunHistoryCommandId(hand)).toMatch(/^agent-history-\d+$/u);
    expect(readAgentRunHistoryCommandProvenanceV1(hand)).toBeNull();
    expect(readAgentRunHistoryCommandIdV1(hand)).toBeNull();
  });
});

describe('CR4 — the verdict state machine (§ 3.11)', () => {
  function markedCommand(actionId: string, operationClass: AgentRunCommandProvenanceV1['operationClass'] = 'non-destructive-effects') {
    const target = command('Brightness ' + actionId);
    markAgentRunHistoryCommandV1(target, { ...PROVENANCE, actionId, operationClass });
    return target;
  }

  it('tracks only witnessed commands — a hand edit can never reach the ledger', () => {
    const ledger = createAgentInstantVerdictLedgerV1();
    const hand = command('Brush stroke');
    ledger.noteWitnessedCommit(hand);
    expect(ledger.stateOf(hand)).toBeNull();
    expect(ledger.unresolvedCount()).toBe(0);

    const marked = markedCommand('action-a');
    ledger.noteWitnessedCommit(marked);
    ledger.noteWitnessedCommit(marked);
    expect(ledger.stateOf(marked)).toEqual({ state: 'unresolved-applied' });
    expect(ledger.unresolvedCount()).toBe(1);
  });

  it('writes kept exactly once per unresolved mark on explicit Keep', () => {
    const ledger = createAgentInstantVerdictLedgerV1();
    ledger.noteWitnessedCommit(markedCommand('action-a'));
    ledger.noteWitnessedCommit(markedCommand('action-b', 'layer-properties'));

    expect(ledger.settleKept()).toEqual([
      { operationClass: 'non-destructive-effects', verdict: 'kept' },
      { operationClass: 'layer-properties', verdict: 'kept' },
    ]);
    // A second Keep settles nothing: the marks are already settled.
    expect(ledger.settleKept()).toEqual([]);
    expect(ledger.unresolvedCount()).toBe(0);
  });

  it('makes an observed Undo provisional, and Redo cancels it', () => {
    const ledger = createAgentInstantVerdictLedgerV1();
    const marked = markedCommand('action-a');
    ledger.noteWitnessedCommit(marked);

    ledger.observeUndo(marked);
    expect(ledger.stateOf(marked)).toMatchObject({ state: 'pending-undone' });
    // The whole point: an Undo alone writes nothing, because Redo can still
    // make the preference claim false.
    expect(ledger.settleKept()).toEqual([]);

    ledger.observeRedo(marked);
    expect(ledger.stateOf(marked)).toEqual({ state: 'unresolved-applied' });
    expect(ledger.settleKept()).toEqual([{ operationClass: 'non-destructive-effects', verdict: 'kept' }]);
  });

  it('writes undone only when a divergent commit retires the redo branch', () => {
    const ledger = createAgentInstantVerdictLedgerV1();
    const undone = markedCommand('action-a');
    const kept = markedCommand('action-b', 'selection-algebra');
    ledger.noteWitnessedCommit(undone);
    ledger.noteWitnessedCommit(kept);
    ledger.observeUndo(undone);

    expect(ledger.settleUndoneOnDivergentCommit())
      .toEqual([{ operationClass: 'non-destructive-effects', verdict: 'undone' }]);
    // A still-applied mark is not swept up by the divergent commit.
    expect(ledger.stateOf(kept)).toEqual({ state: 'unresolved-applied' });
    expect(ledger.settleUndoneOnDivergentCommit()).toEqual([]);
  });

  it('ignores an Undo or Redo of a command it is not tracking', () => {
    const ledger = createAgentInstantVerdictLedgerV1();
    const tracked = markedCommand('action-a');
    const foreign = markedCommand('action-b');
    ledger.noteWitnessedCommit(tracked);

    ledger.observeUndo(foreign);
    ledger.observeRedo(tracked);
    expect(ledger.stateOf(foreign)).toBeNull();
    expect(ledger.stateOf(tracked)).toEqual({ state: 'unresolved-applied' });
  });

  it('writes nothing on discard — abandonment is not a verdict', () => {
    const ledger = createAgentInstantVerdictLedgerV1();
    const marked = markedCommand('action-a');
    ledger.noteWitnessedCommit(marked);
    ledger.observeUndo(markedCommand('action-b'));

    ledger.discard();

    expect(ledger.stateOf(marked)).toBeNull();
    expect(ledger.unresolvedCount()).toBe(0);
    expect(ledger.settleKept()).toEqual([]);
    expect(ledger.settleUndoneOnDivergentCommit()).toEqual([]);
  });

  it('keeps two sessions from settling each other\u2019s marks', () => {
    const first = createAgentInstantVerdictLedgerV1();
    const second = createAgentInstantVerdictLedgerV1();
    const marked = markedCommand('action-a');
    first.noteWitnessedCommit(marked);

    expect(second.settleKept()).toEqual([]);
    expect(first.settleKept()).toHaveLength(1);
  });
});
