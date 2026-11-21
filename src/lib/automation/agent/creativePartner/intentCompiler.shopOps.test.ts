import { expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1, creativeAssignmentGraphFixtureV1 } from './assignmentFixtures';
import { interpretCreativeAssignmentLocallyV1, interpretCreativeAssignmentForModelV1 } from './intentCompiler';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';

const attempt = creativeAssignmentAttemptFixtureV1();
const base = { ...creativeAssignmentGraphFixtureV1(), operations: [], regions: [], protection: null };
const scope = { kind: 'whole-photo' } as const;
const brief = { ...creativeAssignmentBriefFixtureV1(), clauses: [] };

function interpret(text: string, input: Partial<Parameters<typeof interpretCreativeAssignmentLocallyV1>[0]> = {}) {
  const result = interpretCreativeAssignmentLocallyV1({ attempt, brief, graph: base, currentDraft: null, scope, ...input, text });
  if (result.code !== 'interpreted') throw new Error(JSON.stringify(result));
  return result;
}

it.each([
  ['Center this locker on pure white at 1000 × 1000 with 6% margin', 'more margin', { kind: 'frame-subject', squarePixels: 1000, marginPermille: 100 }],
  ['ground the locker with a shadow', 'softer shadow', { kind: 'floor-shadow', softnessPermille: 1350, strengthPermille: 500 }],
  ['add a soft contact shadow under this mailbox', 'a bit less', { kind: 'floor-shadow', softnessPermille: 1000, strengthPermille: 425 }],
])('steers and reverses %s', (words, steering, operation) => {
  const first = interpret(words);
  expect(first.graph.operations).toHaveLength(1);
  expect(first.brief.clauses).toHaveLength(1);
  const firstStep = { before: base, after: first.graph };
  const second = interpret(steering, {
    attempt: { ...attempt, intentRevision: 2 }, brief: { ...first.brief, intentRevision: 2 }, graph: first.graph,
    conversation: { lastChange: { ...firstStep, wordings: [words] }, lastStep: firstStep },
  });
  expect(second.graph.operations).toEqual([expect.objectContaining(operation)]);
  const undo = interpret('undo that', {
    attempt: { ...attempt, intentRevision: 3 }, brief: { ...second.brief, intentRevision: 3 }, graph: second.graph,
    conversation: { lastChange: { ...firstStep, wordings: [words] }, lastStep: { before: first.graph, after: second.graph } },
  });
  expect(undo.graph).toEqual(first.graph);
  const remove = interpret('undo that', {
    attempt: { ...attempt, intentRevision: 2 }, brief: { ...first.brief, intentRevision: 2 }, graph: first.graph,
    conversation: { lastChange: { ...firstStep, wordings: [words] }, lastStep: firstStep },
  });
  expect(remove.graph).toEqual(base);
});

it('validates the extra on-device fields while keeping legacy operations valid', () => {
  const legacy = { kind: 'frame-subject', marginPermille: 60, square: 1 };
  expect(parseCreativeAssignmentOperationValueV1(legacy)).toEqual(legacy);
  expect(parseCreativeAssignmentOperationValueV1({ ...legacy, squarePixels: 1000 })).toEqual({ ...legacy, squarePixels: 1000 });
  expect(parseCreativeAssignmentOperationValueV1({ ...legacy, square: 0, squarePixels: 1000 })).toBeNull();
  expect(parseCreativeAssignmentOperationValueV1({ kind: 'floor-shadow', strengthPermille: 500, softnessPermille: 5000 })).toBeNull();
  const result = interpretCreativeAssignmentForModelV1({
    attempt: { ...attempt, origin: 'model' }, brief, graph: base, currentDraft: null, scope, text: 'square 1200×1200 on white',
  });
  expect(result.code === 'interpreted' ? result.graph.operations : []).toEqual([]);
});
