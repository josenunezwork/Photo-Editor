import { afterEach, describe, expect, it } from 'vitest';
import { creativeAssignmentGraphFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentOperationV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { isStraightenRequestV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { askNextWords } from './askNextWordsChoice';
import { noteAskVagueReadings, peekAskVagueReadings } from './askNextWordsChoiceReadings';
import { askOnDeviceGraphV1 } from './askOnDevice';

const WORDS = 'fix this';
const graph = (...kinds: CreativeAssignmentOperationV1['kind'][]) => ({ ...creativeAssignmentGraphFixtureV1(),
  operations: kinds.map(kind => ({ kind }) as CreativeAssignmentOperationV1) });
const ids = (input: Parameters<typeof askNextWords>[0]) => askNextWords(input).map(step => step.id);

describe('the other readings of a vague request in the next-words row', () => {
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
    expect(ids({ ...answered, readings: ['straighten'] })).toEqual(['straighten']);
  });

  it('asks for the photo by name, so a layer selected beside Ask never takes the words, and drafts what the short words do', () => {
    const steps = askNextWords({ graph: null, kept: false, readings: ['brighter', 'straighten'] });
    expect(steps.every(({ text }) => /\bthe photo\b/u.test(text))).toBe(true);
    const [brighter, straighten] = steps.map(({ text }) => text) as [string, string];
    const photo = { documentId: 'mug', width: 1200, height: 800 };
    const drafted = (text: string) => askOnDeviceGraphV1(text, photo)?.operations;
    expect(drafted(brighter)).toMatchObject([{ kind: 'exposure', scope: { kind: 'whole-photo' } }]);
    expect(drafted(brighter)).toEqual(drafted('make it brighter'));
    expect(isStraightenRequestV1(straighten)).toBe(true);
  });

  it('drops a reading only when that reading itself was turned down', () => {
    const answered = { graph: null, kept: false, readings: ['brighter', 'straighten'] as const };
    expect(ids({ ...answered, stack: { discarded: ['fix the exposure'] } })).toEqual(['brighter', 'straighten']);
    expect(ids({ ...answered, stack: { discarded: ['Make it brighter.'], refused: ['straighten it'] } })).toEqual([]);
    expect(ids({ ...answered, stack: { discarded: askNextWords(answered).map(({ text }) => text) } })).toEqual([]);
  });
});

describe('the noted readings', () => {
  afterEach(() => noteAskVagueReadings(null));
  it('belong to the words and to the photo as it was measured', () => {
    const mug = { id: 'mug', revision: 3 };
    noteAskVagueReadings({ documentId: 'mug', revision: 3, text: WORDS, readings: ['brighter'], seen: 'dim' });
    expect(peekAskVagueReadings(mug, ` ${WORDS} `)).toMatchObject({ readings: ['brighter'], seen: 'dim' });
    for (const [document, words] of [[{ ...mug, id: 'lamp' }, WORDS], [mug, 'warmer'], [null, WORDS]] as const) {
      expect(peekAskVagueReadings(document, words)).toEqual({ readings: [], seen: null });
    }
    // An edit ends the offers. The answer stays the one that was given.
    expect(peekAskVagueReadings({ ...mug, revision: 4 }, WORDS)).toEqual({ readings: [], seen: 'dim' });
  });
});
