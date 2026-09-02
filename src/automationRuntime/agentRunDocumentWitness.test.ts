import { describe, expect, it } from 'vitest';

import { adjacentPlaceDocumentCompositeWitness, agentRunDocumentGeneration } from './agentRunDocumentWitness';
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
