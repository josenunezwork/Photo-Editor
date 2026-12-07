import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentBriefFixtureV1 } from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { creativeAssignmentFieldChangesV1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';

const EMPTY: CreativeAssignmentGraphV1 = { version: 'creative-assignment-graph-v1', sourceDigest: 'a'.repeat(64), operations: [], regions: [], protection: null };
function read(text: string) {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
    graph: EMPTY, currentDraft: null, scope: { kind: 'whole-photo' as const }, text,
  });
  if (result.code !== 'interpreted') throw new Error(result.reason);
  const changes = creativeAssignmentFieldChangesV1(EMPTY, result.graph).map(change => `${change.kind}.${change.field}`);
  const values = Object.fromEntries(creativeAssignmentFieldChangesV1(EMPTY, result.graph).map(change => [`${change.kind}.${change.field}`, change.to]));
  return { supports: result.brief.clauses.map(clause => clause.support), changes, values };
}

describe('descriptive phrasings of looks Ask already has', () => {
  it('reads a warm golden hour glow and a soft vignette as two executable clauses', () => {
    const both = read('add a warm golden hour glow and a soft vignette');
    expect(both.supports).toEqual(['executable', 'executable', 'executable', 'executable']);
    const golden = read('golden hour');
    for (const [field, value] of Object.entries(golden.values)) expect(both.values[field]).toBe(value);
    expect(both.values['vignette.vignettePermille']).toBe(read('a subtle vignette').values['vignette.vignettePermille']);
  });
  it('maps a soft vignette to the small step and a plain one to the full step', () => {
    const soft = read('a soft vignette').values['vignette.vignettePermille']!;
    const plain = read('a vignette').values['vignette.vignettePermille']!;
    expect(Math.abs(soft)).toBeLessThan(Math.abs(plain));
    expect(Math.sign(soft)).toBe(Math.sign(plain));
  });
  it.each(['a subtle vignette', 'a gentle vignette', 'a slight vignette'])('maps %s', text => {
    expect(read(text).supports).toEqual(['executable']);
    expect(read(text).changes).toEqual(['vignette.vignettePermille']);
  });
  it('maps warm sunset glow and a warm golden hour glow to golden hour', () => {
    const golden = read('golden hour');
    expect(read('warm sunset glow')).toEqual(golden);
    expect(read('a warm golden hour glow')).toEqual(golden);
  });
  it('maps heavy grain to more grain than plain grain', () => {
    const heavy = read('heavy grain');
    expect(heavy.supports).toEqual(['executable']);
    expect(heavy.values['film-grain.grainPermille']).toBeGreaterThan(read('grain').values['film-grain.grainPermille']!);
  });
  it.each(['make it feel like a memory', 'a soft memory', 'warm nostalgia glow', 'a heavy mood'])('keeps %s unclear', text => {
    const result = read(text);
    expect(result.supports.every(support => support !== 'executable')).toBe(true);
    expect(result.changes).toEqual([]);
  });
  it('still refuses a contradictory pair of look words', () => {
    expect(read('golden hour winter').changes).toEqual([]);
  });
});
