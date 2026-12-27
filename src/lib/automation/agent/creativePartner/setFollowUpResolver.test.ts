import { describe, expect, it } from 'vitest';
import { resolveSetFollowUp, type AskSetTileDescriptor } from './setFollowUpResolver';

const kept = (ordinal: number): AskSetTileDescriptor => ({ ordinal, id: `tile-${ordinal}`, name: `Photo ${ordinal}`, hasFace: false, isBlurry: false,
  matteConfidence: 'none', warmthScore: 0, brightnessScore: 0.5, skipped: false, kept: true });
const state = { lastFocusedOrdinals: [], lastChangedOrdinals: [1, 2, 3], pendingClarification: null };

describe('taking back a Keep All in everyday words', () => {
  it.each(['No wait, change it back', 'change them back', 'I liked it before', 'undo that'])('"%s" undoes the newest change on every photo of it', words => {
    expect(resolveSetFollowUp(words, [1, 2, 3].map(kept), state)).toMatchObject({ kind: 'resolved', ordinals: [1, 2, 3], action: { type: 'undo', last: true } });
  });
  it('leaves words with a second wish, one photo and other jobs as they were', () => {
    expect(resolveSetFollowUp('undo that, but keep the cake brighter', [1, 2, 3].map(kept), state)).toBeNull();
    expect(resolveSetFollowUp('undo #2', [1, 2, 3].map(kept), state)).toMatchObject({ ordinals: [2], action: { type: 'undo' } });
    expect(resolveSetFollowUp('skip #2', [1, 2, 3].map(kept), state)).toMatchObject({ ordinals: [2], action: { type: 'skip' } });
  });
});
