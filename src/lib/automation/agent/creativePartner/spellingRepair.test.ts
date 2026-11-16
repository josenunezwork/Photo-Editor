import { describe, expect, it } from 'vitest';
import {
  creativeAssignmentAttemptFixtureV1,
  creativeAssignmentBriefFixtureV1,
} from './assignmentFixtures';
import type { CreativeAssignmentGraphV1 } from './assignmentTypes';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { describeAlreadySatisfiedReplyV1, describeCreativeAssignmentDraftReplyV1 } from './replyLine';
import { boundedEditDistanceV1, repairAskSpellingV1 } from './spellingRepair';

const EMPTY: CreativeAssignmentGraphV1 = {
  version: 'creative-assignment-graph-v1',
  sourceDigest: 'a'.repeat(64),
  operations: [],
  regions: [],
  protection: null,
};

function draftReply(text: string): string | null {
  const result = interpretCreativeAssignmentLocallyV1({
    attempt: creativeAssignmentAttemptFixtureV1(),
    brief: { ...creativeAssignmentBriefFixtureV1(), originalText: text, clauses: [] },
    graph: EMPTY,
    currentDraft: null,
    scope: { kind: 'whole-photo' },
    text,
  });
  if (result.code !== 'interpreted') return null;
  if (result.brief.clauses.some(clause => clause.support !== 'executable')) return null;
  return describeCreativeAssignmentDraftReplyV1({
    text,
    before: EMPTY,
    after: result.graph,
  })?.text ?? null;
}

describe('repairAskSpellingV1', () => {
  it('computes bounded edit distance accurately including adjacent transpositions', () => {
    expect(boundedEditDistanceV1('brighten', 'brighten', 2)).toBe(0);
    expect(boundedEditDistanceV1('brigten', 'brighten', 2)).toBe(1);
    expect(boundedEditDistanceV1('brigher', 'brighter', 2)).toBe(1);
    expect(boundedEditDistanceV1('brigthen', 'brighten', 2)).toBe(1);
    expect(boundedEditDistanceV1('imporve', 'improve', 2)).toBe(1);
    expect(boundedEditDistanceV1('abc', 'abcdef', 2)).toBe(3);
  });

  it.each([
    ['brigten it a bit', 'brighten it a bit', [{ from: 'brigten', to: 'brighten' }]],
    ['make it brigher', 'make it brighter', [{ from: 'brigher', to: 'brighter' }]],
    ['make it wamer', 'make it warmer', [{ from: 'wamer', to: 'warmer' }]],
    ['more contast', 'more contrast', [{ from: 'contast', to: 'contrast' }]],
    ['boost vibranse', 'boost vibrance', [{ from: 'vibranse', to: 'vibrance' }]],
    ['reduce satruation', 'reduce saturation', [{ from: 'satruation', to: 'saturation' }]],
    ['make it cinmatic', 'make it cinematic', [{ from: 'cinmatic', to: 'cinematic' }]],
    ['make the backgrond white', 'make the background white', [{ from: 'backgrond', to: 'background' }]],
    ['make it look proffesional', 'make it look professional', [{ from: 'proffesional', to: 'professional' }]],
  ] as const)('repairs "%s" to "%s"', (input, expectedText, expectedRepairs) => {
    expect(repairAskSpellingV1(input)).toEqual({
      text: expectedText,
      repairs: expectedRepairs,
    });
  });

  it('never repairs words shorter than five letters, valid vocabulary words, glued prefixes, or ambiguous matches', () => {
    // Shorter than 5 letters
    expect(repairAskSpellingV1('wrm it').repairs).toEqual([]);
    expect(repairAskSpellingV1('brgt').repairs).toEqual([]);
    // Valid English and photography words
    expect(repairAskSpellingV1('add a lens flare').repairs).toEqual([]);
    expect(repairAskSpellingV1('warmer pleased').repairs).toEqual([]);
    expect(repairAskSpellingV1('andes warmer').repairs).toEqual([]);
    expect(repairAskSpellingV1('justly warmer').repairs).toEqual([]);
    expect(repairAskSpellingV1('make it warmer').repairs).toEqual([]);
    expect(repairAskSpellingV1('deepen the shadows').repairs).toEqual([]);
    // Glued prefixes/suffixes
    expect(repairAskSpellingV1('nowarmer').repairs).toEqual([]);
    expect(repairAskSpellingV1('andwarmer').repairs).toEqual([]);
    expect(repairAskSpellingV1('warmerplease').repairs).toEqual([]);
    // Ambiguous distance-1 candidate ("brightes" is distance 1 from both "brighter" and "brighten")
    expect(repairAskSpellingV1('make it brightes').repairs).toEqual([]);
  });

  it('compiles repaired phrasings and shows the corrected word in Ask’s reply', () => {
    const brigtenReply = draftReply('brigten it a bit');
    expect(brigtenReply).toBe('Brighter, +0.12 EV (“brighten”)');
    expect(brigtenReply?.toLowerCase()).toContain('brighten');

    const brigherReply = draftReply('make it brigher');
    expect(brigherReply).toBe('Brighter, +0.35 EV');
    expect(brigherReply?.toLowerCase()).toContain('brighter');

    const punchierReply = draftReply('make it puncier');
    expect(punchierReply).toBe('More pop (“punchier”)');
    expect(punchierReply?.toLowerCase()).toContain('punchier');

    const satisfied = describeAlreadySatisfiedReplyV1('imporve it');
    expect(satisfied?.text).toBe('This photo already looks balanced (“improve”).');
  });
});
