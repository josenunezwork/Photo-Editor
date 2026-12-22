import { describe, expect, it } from 'vitest';
import type { CreativeAssignmentGraphV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { graphSinceKeep, keptOperationContents, unchangedKeptOperations } from './askExperienceHelpers';

const warmth = { instanceId: 'a', kind: 'color-balance', amount: 26 };
const step = (contrastPermille: number) => ({ instanceId: 'b', kind: 'brightness-contrast', brightnessPermille: -110, contrastPermille });
const graph = (...operations: unknown[]) => ({ operations }) as unknown as CreativeAssignmentGraphV1;

describe('naming a draft made after a Keep', () => {
  const kept = keptOperationContents(graph(warmth, step(40)));

  it('the Keep’s own graph is the Keep itself, so it holds back no edits', () => {
    expect(unchangedKeptOperations(kept, graph(warmth, step(40)))).toBeNull();
  });

  it('a kept step the new request moved counts as the new change; the untouched one stays the Keep’s', () => {
    expect(unchangedKeptOperations(kept, graph(warmth, step(180)))).toEqual(new Set(['a']));
  });

  it('names only what moved: the kept brightness reads as no change, and the draft graph is untouched', () => {
    const draft = graph(warmth, step(180));
    expect(graphSinceKeep(kept, draft).operations).toEqual([warmth, { ...step(180), brightnessPermille: 0 }]);
    expect(draft.operations[1]).toEqual(step(180));
  });
});
