import { afterEach, describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { isStraightenRequestV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { askNextWords } from './askNextWordsChoice';
import { noteAskVagueReadings, peekAskVagueReadings } from './askNextWordsChoiceReadings';

const WORDS = 'fix this';
const graph = (...kinds: CreativeAssignmentOperationV1['kind'][]) => ({ ...creativeAssignmentGraphFixtureV1(),
  operations: kinds.map(kind => ({ kind }) as CreativeAssignmentOperationV1) });
const ids = (input: Parameters<typeof askNextWords>[0]) => askNextWords(input).map(step => step.id);

describe('the other readings of a vague request in the next-words row', () => {
  it('leads the one step after Keep with a reading the kept edit does not already hold', () => {
    const kept = { graph: graph('brightness-contrast'), kept: true, limit: 1 };
    expect(ids({ ...kept, readings: ['brighter', 'straighten'] })).toEqual(['brighter']);
    expect(ids({ ...kept, graph: graph('exposure'), readings: ['brighter', 'straighten'] })).toEqual(['straighten']);
    expect(ids(kept)).toEqual(['vibrant']);
  });

  it('takes the place of trying the same words again after Discard', () => {
    const discarded = { graph: graph('brightness-contrast'), kept: false, discarded: true, discardedWords: WORDS, stack: { discarded: [WORDS] } };
    expect(ids({ ...discarded, readings: ['brighter', 'straighten'] })).toEqual(['brighter', 'straighten', 'edit-words']);
    expect(ids(discarded)).toEqual(['try-again', 'edit-words']);
  });

  it('is the whole row under an open draft and under an answer that changed nothing', () => {
    expect(ids({ graph: graph('brightness-contrast'), kept: false, readings: ['straighten'] })).toEqual(['straighten']);
    expect(ids({ graph: graph('brightness-contrast'), kept: false })).toEqual([]);
    const answered = { graph: null, kept: false };
    expect(ids(answered)).toEqual([]);
    const steps = askNextWords({ ...answered, readings: ['straighten'] });
    expect(steps.map(step => step.id)).toEqual(['straighten']);
    expect(isStraightenRequestV1(steps[0]!.text)).toBe(true);
  });

  it('drops a reading only when that reading itself was turned down', () => {
    const answered = { graph: null, kept: false, readings: ['brighter', 'straighten'] as const };
    expect(ids({ ...answered, stack: { discarded: ['fix the exposure'] } })).toEqual(['brighter', 'straighten']);
    expect(ids({ ...answered, stack: { discarded: ['Make it brighter.'], refused: ['straighten it'] } })).toEqual([]);
  });
});

describe('the noted readings', () => {
  afterEach(() => noteAskVagueReadings(null));
  it('belong to the words and the photo they were measured for', () => {
    noteAskVagueReadings({ documentId: 'mug', text: WORDS, readings: ['brighter'] });
    expect(peekAskVagueReadings('mug', ` ${WORDS} `)).toEqual(['brighter']);
    expect(peekAskVagueReadings('lamp', WORDS)).toEqual([]);
    expect(peekAskVagueReadings('mug', 'warmer')).toEqual([]);
    expect(peekAskVagueReadings(undefined, WORDS)).toEqual([]);
  });
});
