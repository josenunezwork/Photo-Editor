import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { analysePhotoStatistics } from './photoStatistics';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
const measured = (r: number, g = r, b = r) => analysePhotoStatistics(new Uint8Array(Array.from({ length: 100 }, (_, i) => [r + i % 20, g + i % 20, b + i % 20, 255]).flat()))!;
function interpret(text: string, graph = EMPTY, photoStatistics = measured(100)) {
  return interpretCreativeAssignmentLocallyV1({ text, graph, photoStatistics, currentDraft: null, scope: { kind: 'whole-photo' },
    attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] } });
}
function operations(text: string, graph = EMPTY, stats = measured(100)) {
  const result = interpret(text, graph, stats);
  expect(result.code).toBe('interpreted');
  if (result.code !== 'interpreted') throw new Error(result.code);
  expect(result.brief.clauses.every(clause => clause.support === 'executable')).toBe(true);
  return result.graph.operations;
}

it.each(['reduce the noise', 'reduce noise', 'make it less grainy', 'less grain', 'clean up the noise', 'denoise'])('offers denoise for %s without inventing film grain', text => {
  const result = interpret(text);
  expect(result.code).toBe('interpreted');
  if (result.code !== 'interpreted') throw new Error(result.code);
  expect(result.graph.operations).toEqual([]);
  expect(result.brief.clauses[0]?.support).toBe('guided');
});
it.each(['make it less grainy', 'less grain'])('reduces existing film grain for %s', text => {
  const graph: CreativeAssignmentGraphV1 = { ...EMPTY, operations: [{ kind: 'film-grain', grainPermille: 200, scope: { kind: 'whole-photo' }, instanceId: 'grain' }] };
  expect(operations(text, graph).find(op => op.kind === 'film-grain')?.grainPermille).toBeLessThan(200);
});


it.each(['more grain with less grain', 'add grain and less grain', 'increase the grain and less grain'])('keeps opposing grain wishes ambiguous for %s', text => {
  const result = interpret(text);
  if (result.code !== 'interpreted') throw new Error(result.code);
  expect(result.graph.operations).toEqual([]);
  expect(result.brief.clauses.every(clause => clause.support === 'needs-clarification')).toBe(true);
});
