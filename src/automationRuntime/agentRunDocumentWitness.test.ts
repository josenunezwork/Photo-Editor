import { describe, expect, it } from 'vitest';

import {
  adjacentPlaceDocumentCompositeWitness,
  agentRunDocumentGeneration,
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
