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

describe('complaints describe a problem to correct', () => {
  it.each(['flat', 'dull', 'washed out', 'lifeless'])('corrects a photo that looks %s with measured contrast and clarity', problem => {
    for (const text of [`it looks ${problem}`, `it is ${problem}`, `it is too ${problem}`]) {
      const ops = operations(text);
      expect(ops).toContainEqual(expect.objectContaining({ kind: 'brightness-contrast', contrastPermille: expect.any(Number) }));
      expect(ops.find(op => op.kind === 'brightness-contrast')?.contrastPermille).toBeGreaterThan(0);
      expect(ops.find(op => op.kind === 'clarity')?.amountPermille).toBeGreaterThan(0);
    }
  });
  it.each([
    ['dark', 'exposure', 'exposureMilliEv', 1], ['bright', 'exposure', 'exposureMilliEv', -1],
    ['yellow', 'temperature', 'temperaturePermille', -1], ['blue', 'temperature', 'temperaturePermille', 1],
    ['red', 'temperature', 'temperaturePermille', -1], ['green', 'temperature', 'tintPermille', 1],
    ['orange', 'temperature', 'temperaturePermille', -1], ['contrasty', 'brightness-contrast', 'contrastPermille', -1],
    ['saturated', 'vibrance', 'saturationPermille', -1], ['soft', 'sharpen', 'scalePermille', 1], ['harsh', 'clarity', 'amountPermille', -1],
  ])('reverses too %s', (problem, kind, field, sign) => {
    for (const prefix of ['it looks too ', 'it is too ', 'too ']) {
      const op = operations(prefix + problem).find(op => op.kind === kind);
      expect(Math.sign((op as unknown as Record<string, number> | undefined)?.[field] ?? 0)).toBe(sign);
    }
  });
  it('continues the correction when the next request is more', () => {
    for (const words of ['it looks flat', 'it looks dull', 'it is too red', 'it is too soft']) {
      const first = interpret(words);
      if (first.code !== 'interpreted') throw new Error(first.code);
      const next = interpretCreativeAssignmentLocallyV1({ text: 'more', graph: first.graph, currentDraft: null, scope: { kind: 'whole-photo' },
        attempt: creativeAssignmentAttemptFixtureV1(), brief: { ...creativeAssignmentBriefFixtureV1(), clauses: [] },
        conversation: { lastChange: { before: EMPTY, after: first.graph, wordings: [words] }, lastStep: { before: EMPTY, after: first.graph } } });
      expect(next.code).toBe('interpreted');
      if (next.code !== 'interpreted') throw new Error(next.code);
      for (const op of first.graph.operations) {
        const after = next.graph.operations.find(item => item.kind === op.kind)!;
        for (const [key, value] of Object.entries(op)) {
          if (typeof value === 'number' && value !== 0 && key !== 'radiusPixels' && key !== 'stdDevMilliPixels') {
            const amount = (after as unknown as Record<string, number>)[key]!;
            expect(Math.sign(amount)).toBe(Math.sign(value));
            expect(Math.abs(amount)).toBeGreaterThan(Math.abs(value));
          }
        }
      }
    }
  });
  it('keeps deliberate flat styling distinct from a complaint', () => {
    expect(operations('make it flatter').find(op => op.kind === 'brightness-contrast')?.contrastPermille).toBeLessThan(0);
  });
});

describe('named colour problems use measured white balance', () => {
  it.each([
    ['blue', 'temperaturePermille', 1], ['yellow', 'temperaturePermille', -1], ['orange', 'temperaturePermille', -1],
    ['red', 'temperaturePermille', -1], ['green', 'tintPermille', 1], ['magenta', 'tintPermille', -1],
  ])('corrects a named %s cast even on a neutral photo', (colour, field, sign) => {
    const op = operations(`remove the ${colour} cast`).find(op => op.kind === 'temperature');
    expect(Math.sign((op as unknown as Record<string, number> | undefined)?.[field] ?? 0)).toBe(sign);
  });
  it('sizes a named cast from neutral measurements', () => {
    const neutral = operations('remove the blue cast', EMPTY, measured(120)).find(op => op.kind === 'temperature')!;
    const blue = operations('remove the blue cast', EMPTY, measured(100, 112, 135)).find(op => op.kind === 'temperature')!;
    expect(blue.temperaturePermille).toBeGreaterThan(neutral.temperaturePermille);
  });
  it.each(['less yellow overall', 'fix the white balance', 'neutralise the colours', 'neutralize the colors'])('drafts %s locally', text => {
    expect(operations(text, EMPTY, measured(130, 125, 105)).some(op => op.kind === 'temperature')).toBe(true);
  });
});

it('explains a small named-cast correction when the measured reference is neutral', async () => {
  const { CREATIVE_ASSIGNMENT_REPLY_COPY_V1: copy, describeCreativeAssignmentDraftReplyV1 } = await import('./replyLine');
  const result = interpret('remove the blue cast', EMPTY, measured(120));
  if (result.code !== 'interpreted') throw new Error(result.code);
  const reply = describeCreativeAssignmentDraftReplyV1({ text: 'remove the blue cast', before: EMPTY, after: result.graph });
  expect(reply?.text).toContain(copy.smallCastCorrection('blue', ''));
  const stronger = interpret('remove the blue cast', EMPTY, measured(100, 112, 135));
  if (stronger.code !== 'interpreted') throw new Error(stronger.code);
  const measuredReply = describeCreativeAssignmentDraftReplyV1({ text: 'remove the blue cast', before: EMPTY, after: stronger.graph });
  expect(measuredReply?.text).toContain(copy.correctedColour(''));
});

it('does not stack a large warming jump when removing a blue cast after warming the draft', () => {
  const cyanStats = measured(96, 120, 148);
  const portraitDraft: CreativeAssignmentGraphV1 = {
    ...EMPTY,
    operations: [{ kind: 'temperature', instanceId: 'temp-1', scope: { kind: 'whole-photo' }, temperaturePermille: 230, tintPermille: 0 }],
  };
  const afterCast = interpret('remove the blue cast', portraitDraft, cyanStats);
  if (afterCast.code !== 'interpreted') throw new Error(afterCast.code);
  const finalTemp = afterCast.graph.operations.find(op => op.kind === 'temperature');
  expect(finalTemp?.kind === 'temperature' ? finalTemp.temperaturePermille : 999).toBe(280);
});
