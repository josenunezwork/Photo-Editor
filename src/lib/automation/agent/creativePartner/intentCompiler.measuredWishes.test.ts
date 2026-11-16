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

describe('vague wishes read the photo', () => {
  it.each(['make it pop', 'make it look professional', 'make it punchy', 'make it nicer'])('makes a measured, visible draft for %s', text => {
    const dark = operations(text, EMPTY, measured(40));
    const bright = operations(text, EMPTY, measured(170));
    expect(dark).not.toEqual(bright);
    expect(dark.find(op => op.kind === 'clarity')?.amountPermille).toBeGreaterThan(0);
  });
});

