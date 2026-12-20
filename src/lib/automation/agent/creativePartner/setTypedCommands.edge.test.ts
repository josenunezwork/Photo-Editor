import { describe, expect, it } from 'vitest';
import {
  appendSetFollowUpWords,
  emptySetFollowUpLog,
  newestLiveSetFollowUp,
  resolveSetFollowUp,
  undoNewestSetFollowUp,
  undoNewestSetFollowUpFor,
  wordsFor,
  type AskSetTileDescriptor,
  type SetFollowUpConversationState,
} from './setFollowUpResolver';
import { readAskSetRequest } from './setRequestCompiler';

function makeTiles(count: number, names?: readonly string[]): readonly AskSetTileDescriptor[] {
  return Array.from({ length: count }, (_, i) => ({
    ordinal: i + 1,
    id: `tile-${i + 1}`,
    name: names?.[i] ?? `Photo ${i + 1}.jpg`,
    hasFace: false,
    isBlurry: false,
    matteConfidence: 'high',
    warmthScore: 0.01,
    brightnessScore: 0.22,
    colorRangeFractions: [0.02, 0.01, 0, 0, 0.02, 0],
    skipped: false,
    kept: false,
  }));
}

const emptyState: SetFollowUpConversationState = {
  lastFocusedOrdinals: [],
  pendingClarification: null,
};

describe('typed commands on large sets (100+ photos)', () => {
  const tiles120 = makeTiles(120);

  // Defect: setFollowUpResolver.ts:175,216,225,477,487,497 cap ordinals at \d{1,2} (1..99), returning null for #100+ in 100-500 photo sets.
  it.fails('resolves skip, include, undo, and targeted adjustments for tile #100 and above', () => {
    expect(resolveSetFollowUp('skip #100', tiles120, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [100],
      action: { type: 'skip' },
      targetedBy: 'ordinal',
    });
    expect(resolveSetFollowUp('include #105', tiles120, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [105],
      action: { type: 'include' },
      targetedBy: 'ordinal',
    });
    expect(resolveSetFollowUp('undo #112', tiles120, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [112],
      action: { type: 'undo' },
      targetedBy: 'ordinal',
    });
    expect(resolveSetFollowUp('make #100 warmer', tiles120, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [100],
      action: { type: 'adjust' },
      targetedBy: 'ordinal',
    });
    expect(resolveSetFollowUp('brighten #120', tiles120, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [120],
      action: { type: 'adjust' },
      targetedBy: 'ordinal',
    });
  });

  // Defect: setFollowUpResolver.ts:175,188,197 cap clarification replies and first/last counts at \d{1,2} (1..99).
  it.fails('resolves clarification replies and range counts above 99 on a 120-photo set', () => {
    const clarifying: SetFollowUpConversationState = {
      lastFocusedOrdinals: [],
      pendingClarification: {
        pendingAction: { type: 'skip' },
        candidateOrdinals: [100, 105],
        originalTargetPhrase: 'the red shoe',
      },
    };
    expect(resolveSetFollowUp('#105', tiles120, clarifying)).toMatchObject({
      kind: 'resolved',
      ordinals: [105],
      action: { type: 'skip' },
      targetedBy: 'clarification',
    });
    expect(resolveSetFollowUp('skip the first 100 photos', tiles120, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: Array.from({ length: 100 }, (_, i) => i + 1),
      action: { type: 'skip' },
      targetedBy: 'ordinal',
    });
  });

  // Defect: setFollowUpResolver.ts:216 caps ordinals at \d{1,2}, so "skip #100" on a 5-photo set returns null instead of out-of-range.
  it.fails('reports out-of-range for #100 on a 5-photo set instead of silently returning null', () => {
    expect(resolveSetFollowUp('skip #100', makeTiles(5), emptyState)).toEqual({
      kind: 'out-of-range',
      requestedOrdinal: 100,
      maxOrdinal: 5,
    });
  });

  // Defect: setRequestCompiler.ts:82-90,200,222 cap reference ordinals at \d{1,2}, silently truncating "#105" to ordinal 10.
  it.fails('parses reference-look ordinals >= 100 in readAskSetRequest ("match these to #105")', () => {
    const intent = readAskSetRequest('match these to #105', { hasOpenDocument: false, availableSetCount: 120 });
    expect(intent?.referenceLook).toEqual({ target: { ordinal: 105 }, extraWords: null });
  });
  // Defect: setRequestCompiler.ts:242-250 stripSetFramingWords omits "resize"/"scale", so line 469's resize/scale matcher never fires for "resize all photos to 1000x1000" and routes it to engineStepWords.
  it.fails('compiles "resize all photos to 1000x1000" locally into frameSize instead of sending it to the image engine', () => {
    const resized = readAskSetRequest('resize all photos to 1000x1000', { hasOpenDocument: false, availableSetCount: 4 });
    expect(resized?.engineStepWords).toBeNull();
    expect(resized?.backgroundFill?.frameSize).toEqual({ width: 1000, height: 1000 });
  });
});

describe('typed commands edge cases: empty, single-photo, odd filenames, zero/large sizes', () => {
  it('returns null cleanly on an empty set or blank input', () => {
    expect(resolveSetFollowUp('skip #1', [], emptyState)).toBeNull();
    expect(resolveSetFollowUp('   ', makeTiles(3), emptyState)).toBeNull();
  });

  it('resolves unique attribute targets on a 1-photo set and handles odd characters in photo names without throwing', () => {
    const one = makeTiles(1, ['red [shoe] (copy) + $100 ^2.jpg']);
    expect(resolveSetFollowUp('the warm one is too dark', one, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [1],
      action: { type: 'adjust', words: 'too dark' },
      targetedBy: 'attribute',
    });

    const oddNames = makeTiles(3, [
      'IMG_[red]+(shoe)_$1.jpg',
      'café-ürban (2).png',
      'plain_item_3.webp',
    ]);
    expect(resolveSetFollowUp('skip the red shoe', oddNames, emptyState)).toMatchObject({
      kind: 'resolved',
      ordinals: [1],
      action: { type: 'skip' },
      targetedBy: 'attribute',
    });
  });

  it('refuses 0x0 and oversized >4096px dimensions as local frame sizes while accepting valid explicit sizes', () => {
    const zero = readAskSetRequest('make all photos 0x0', { hasOpenDocument: false, availableSetCount: 4 });
    expect(zero?.backgroundFill?.frameSize).toBeUndefined();
    const huge = readAskSetRequest('make all photos 9000x9000', { hasOpenDocument: false, availableSetCount: 4 });
    expect(huge?.backgroundFill?.frameSize).toBeUndefined();
    const valid = readAskSetRequest('make all photos 1000x1000', { hasOpenDocument: false, availableSetCount: 4 });
    expect(valid?.backgroundFill?.frameSize).toEqual({ width: 1000, height: 1000 });
  });

  it('marks a whole-set log entry undone once every photo in a 1-photo set excludes it via undo #1', () => {
    const log = emptySetFollowUpLog();
    appendSetFollowUpWords(log, 'all', 'warmer');
    expect(undoNewestSetFollowUpFor(log, 1, 1)?.words).toBe('warmer');
    expect(log.entries[0]?.undone).toBe(true);
    expect(wordsFor(1, log)).toEqual([]);
    expect(newestLiveSetFollowUp(log, 1)).toBeNull();
    expect(undoNewestSetFollowUp(log, 1)).toBeNull();
  });
});
