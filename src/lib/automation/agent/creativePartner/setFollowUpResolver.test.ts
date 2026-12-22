import { describe, expect, it } from 'vitest';
import {
  appendSetFollowUpWords,
  emptySetFollowUpLog,
  resolveSetFollowUp,
  undoNewestSetFollowUp,
  undoNewestSetFollowUpFor,
  withdrawSetFollowUpWords,
  wordsFor,
  type AskSetTileDescriptor,
  type SetFollowUpConversationState,
} from './setFollowUpResolver';

function makeTiles(): readonly AskSetTileDescriptor[] {
  return [
    {
      ordinal: 1,
      id: 't1',
      name: 'IMG_0001.JPG',
      hasFace: false,
      isBlurry: false,
      matteConfidence: 'high',
      warmthScore: 0.01,
      brightnessScore: 0.22,
      colorRangeFractions: [0.02, 0.01, 0, 0, 0.15, 0],
      skipped: false,
      kept: false,
    },
    {
      ordinal: 2,
      id: 't2',
      name: 'IMG_0002.JPG',
      hasFace: false,
      isBlurry: false,
      matteConfidence: 'high',
      warmthScore: 0.02,
      brightnessScore: 0.24,
      colorRangeFractions: [0.22, 0.02, 0, 0, 0, 0],
      skipped: false,
      kept: false,
    },
    {
      ordinal: 3,
      id: 't3',
      name: 'IMG_0003.JPG',
      hasFace: true,
      isBlurry: false,
      matteConfidence: 'high',
      warmthScore: 0.14,
      brightnessScore: 0.2,
      colorRangeFractions: [0.04, 0.08, 0, 0, 0, 0],
      skipped: false,
      kept: false,
    },
    {
      ordinal: 4,
      id: 't4',
      name: 'IMG_0004.JPG',
      hasFace: false,
      isBlurry: true,
      matteConfidence: 'low',
      warmthScore: -0.03,
      brightnessScore: 0.18,
      colorRangeFractions: [0.19, 0, 0, 0, 0, 0],
      skipped: false,
      kept: false,
    },
  ];
}

describe('setFollowUpResolver', () => {
  const emptyState: SetFollowUpConversationState = {
    lastFocusedOrdinals: [],
    pendingClarification: null,
  };

  it.each(['a bit less', 'more', 'warmer'])('resolves %s against the active set', words => {
    expect(resolveSetFollowUp(words, makeTiles().slice(0, 3), emptyState)).toEqual({ kind: 'whole-set-adjust', words });
  });

  it.each([['2 is blurry', 'sharper'], ['2 and 3 are dark', 'too dark'], ['#2 looks a bit dark', 'a bit too dark'], ['2 is grainy', 'too grainy']])(
    'corrects the fault "%s" names', (text, words) => {
      expect(resolveSetFollowUp(text, makeTiles(), emptyState)).toMatchObject({ action: { type: 'adjust', words } });
    });

  it('undoes the active set when the request refers to the whole change', () => {
    expect(resolveSetFollowUp('undo that', makeTiles().slice(0, 3), emptyState)).toMatchObject({
      kind: 'resolved', ordinals: [1, 2, 3], action: { type: 'undo', last: true },
    });
    // A named photo's Undo is not "the last change".
    expect(resolveSetFollowUp('undo #2', makeTiles(), emptyState)).toMatchObject({ action: { type: 'undo' } });
    expect(resolveSetFollowUp('undo #2', makeTiles(), emptyState)).not.toMatchObject({ action: { last: true } });
  });

  it('resolves visible grid ordinals ("the third one") and chained "undo that one only"', () => {
    const tiles = makeTiles();
    const third = resolveSetFollowUp('the third one is too warm', tiles, emptyState);
    expect(third).toEqual({
      kind: 'resolved',
      ordinals: [3],
      action: { type: 'adjust', words: 'too warm' },
      focusOrdinals: [3],
      targetedBy: 'ordinal',
    });

    const afterThird: SetFollowUpConversationState = {
      lastFocusedOrdinals: [3],
      pendingClarification: null,
    };
    const undoThat = resolveSetFollowUp('undo that one only', tiles, afterThird);
    expect(undoThat).toEqual({
      kind: 'resolved',
      ordinals: [3],
      action: { type: 'undo' },
      focusOrdinals: [3],
      targetedBy: 'focus',
    });
  });

  it('resolves "skip the blurry ones" and unique on-device "the warm one"', () => {
    const tiles = makeTiles();
    const blurry = resolveSetFollowUp('skip the blurry ones', tiles, emptyState);
    expect(blurry).toEqual({
      kind: 'resolved',
      ordinals: [4],
      action: { type: 'skip', reasonNote: 'Skipped — blurry' },
      focusOrdinals: [4],
      targetedBy: 'subset',
    });

    const warmOne = resolveSetFollowUp('the warm one is too bright', tiles, emptyState);
    expect(warmOne).toEqual({
      kind: 'resolved',
      ordinals: [3],
      action: { type: 'adjust', words: 'too bright' },
      focusOrdinals: [3],
      targetedBy: 'attribute',
    });
  });

  it('asks once showing candidate tile numbers for unprovable object nouns ("the one with the red shoe") and resolves on numeric reply', () => {
    const tiles = makeTiles();
    const askOnce = resolveSetFollowUp('the one with the red shoe is too warm', tiles, emptyState);
    expect(askOnce).toMatchObject({
      kind: 'clarify-once',
      candidateOrdinals: [2, 4],
      targetPhrase: 'the one with the red shoe',
    });

    if (askOnce?.kind !== 'clarify-once') throw new Error('Expected clarify-once');
    const answered = resolveSetFollowUp('#2', tiles, {
      lastFocusedOrdinals: [],
      pendingClarification: askOnce.pending,
    });
    expect(answered).toEqual({
      kind: 'resolved',
      ordinals: [2],
      action: { type: 'adjust', words: 'too warm' },
      focusOrdinals: [2],
      targetedBy: 'clarification',
    });
  });

  it('marks skip/include by explicit numbers as ordinal and every relative reference as something else', () => {
    const tiles = makeTiles();
    const focused: SetFollowUpConversationState = { lastFocusedOrdinals: [2], pendingClarification: null };
    const targetOf = (text: string) => {
      const resolved = resolveSetFollowUp(text, tiles, focused);
      return resolved?.kind === 'resolved' ? resolved.targetedBy : resolved?.kind;
    };
    for (const text of ['skip #2', 'include #3', 'skip the third one', 'skip the last two', 'include photo 1', 'skip #1 and #3']) {
      expect(targetOf(text), text).toBe('ordinal');
    }
    expect(targetOf('skip that one')).toBe('focus');
    expect(targetOf('include this photo')).toBe('focus');
    expect(targetOf('skip the blurry ones')).toBe('subset');
    expect(targetOf('skip the warm one')).toBe('attribute');
    expect(targetOf('the warm one')).toBe('attribute');
    expect(targetOf('undo')).toBe('last-changed');
  });
});

describe('set follow-up log', () => {
  it('gives each photo the live entries that apply to it, in the order given', () => {
    const log = emptySetFollowUpLog();
    appendSetFollowUpWords(log, [2], 'warmer');
    appendSetFollowUpWords(log, 'all', 'darker', [3]);
    appendSetFollowUpWords(log, [1, 2], 'more contrast');
    expect(wordsFor(1, log)).toEqual(['darker', 'more contrast']);
    expect(wordsFor(2, log)).toEqual(['warmer', 'darker', 'more contrast']);
    expect(wordsFor(3, log)).toEqual([]);
    expect(wordsFor(4, log)).toEqual(['darker']);
  });

  it('"undo that" marks the newest live entry undone for every photo', () => {
    const log = emptySetFollowUpLog();
    appendSetFollowUpWords(log, [2], 'warmer');
    appendSetFollowUpWords(log, 'all', 'darker');
    expect(undoNewestSetFollowUp(log)?.words).toBe('darker');
    expect(wordsFor(1, log)).toEqual([]);
    expect(wordsFor(2, log)).toEqual(['warmer']);
    expect(undoNewestSetFollowUp(log)?.words).toBe('warmer');
    expect(undoNewestSetFollowUp(log)).toBeNull();
    expect(log.entries).toHaveLength(2);
  });

  it('"undo #N" takes the newest words in effect on N, compared by seq across whole-set and numbered words, off N alone', () => {
    const log = emptySetFollowUpLog();
    appendSetFollowUpWords(log, [2], 'warmer');
    appendSetFollowUpWords(log, 'all', 'darker');
    expect(undoNewestSetFollowUpFor(log, 2)?.words).toBe('darker');
    expect(wordsFor(2, log)).toEqual(['warmer']);
    expect(wordsFor(1, log)).toEqual(['darker']);
    expect(undoNewestSetFollowUpFor(log, 2)?.words).toBe('warmer');
    expect(wordsFor(2, log)).toEqual([]);
    expect(undoNewestSetFollowUpFor(log, 2)).toBeNull();
    // The numbered entry no photo carries any more is undone; "undo that" now reaches the whole-set words.
    expect(log.entries[0]!.undone).toBe(true);
    expect(undoNewestSetFollowUp(log)?.words).toBe('darker');
    expect(wordsFor(1, log)).toEqual([]);
  });

  it('withdrawn words never apply and are not what "undo that" reaches', () => {
    const log = emptySetFollowUpLog();
    appendSetFollowUpWords(log, 'all', 'warmer');
    withdrawSetFollowUpWords(appendSetFollowUpWords(log, 'all', 'sharper'));
    expect(wordsFor(1, log)).toEqual(['warmer']);
    expect(undoNewestSetFollowUp(log)?.words).toBe('warmer');
  });
});

describe('a set steered in passing words', () => {
  const idle: SetFollowUpConversationState = { lastFocusedOrdinals: [], pendingClarification: null } as SetFollowUpConversationState;

  it.each([['a bit less on all', 'a bit less'], ['a bit warmer on all of them', 'a bit warmer'], ['a bit less across the set', 'a bit less']])('reads %s as a change to the whole set', (text, words) => {
    expect(resolveSetFollowUp(text, makeTiles(), idle)).toEqual(resolveSetFollowUp(words, makeTiles(), idle));
    expect(resolveSetFollowUp(text, makeTiles(), idle)).toMatchObject({ kind: 'whole-set-adjust' });
  });

  it.each(['not the first one', 'all but #1', 'everything except #1', 'leave #1 alone', "don't change #1"])('reads %s as leaving that photo out', text => {
    expect(resolveSetFollowUp(text, makeTiles(), idle)).toMatchObject({ kind: 'resolved', ordinals: [1], action: { type: 'skip' } });
  });

  it('asks which photo "not this one" is, and takes the one just named', () => {
    const asked = resolveSetFollowUp('not this one', makeTiles(), idle);
    expect(asked).toMatchObject({ kind: 'clarify-once', pending: { pendingAction: { type: 'skip' } } });
    expect(resolveSetFollowUp('not this one', makeTiles(), { ...idle, lastFocusedOrdinals: [2] })).toMatchObject({ kind: 'resolved', ordinals: [2], action: { type: 'skip' } });
  });

  it('finds a photo by the name under it', () => {
    const tiles = makeTiles().map(tile => tile.ordinal === 2 ? { ...tile, name: 'Honey jar.jpg' } : tile);
    expect(resolveSetFollowUp('make the honey jar warmer', tiles, idle)).toMatchObject({ kind: 'resolved', ordinals: [2], action: { type: 'adjust' } });
    expect(resolveSetFollowUp('skip the honey jar', tiles, idle)).toMatchObject({ kind: 'resolved', ordinals: [2], action: { type: 'skip' } });
  });
});
