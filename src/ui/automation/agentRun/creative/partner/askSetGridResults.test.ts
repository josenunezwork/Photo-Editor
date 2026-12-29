import { afterEach, describe, expect, it } from 'vitest';
import {
  askSetBarLine,
  askSetGridFor,
  askSetGridHosted,
  askSetGridKeep,
  askSetGridResults,
  hostAskSetGrid,
  publishAskSetGrid,
  type AskSetGridPublication,
} from './askSetGridResults';
import { askSetGridResultsFor, askSetHiddenDrafts, askSetTileWord } from '@/ui/projects/askSetGridBridge';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import type { AskSetTileView } from './useAskSetController';

function tile(ordinal: number, patch: Partial<AskSetTileView> = {}): AskSetTileView {
  return {
    id: `tile-${ordinal}`, ordinal, name: `Photo ${ordinal}`, projectId: 'project', projectRefId: `photo-${ordinal}`, tabId: null,
    status: 'ready', beforeUrl: `blob:before-${ordinal}`, afterUrl: `blob:after-${ordinal}`, checked: true, skipped: false,
    isReferenceSource: false, hasFace: false, isBlurry: false, matteConfidence: 'none', warmthScore: 0, brightnessScore: 0,
    note: '', busyAction: null, canUndo: false, ...patch,
  };
}

const six = () => [1, 2, 3, 4, 5, 6].map(n => tile(n));

afterEach(() => publishAskSetGrid(null));

describe('askSetGridResults', () => {
  it('un-ticking one draft makes Keep All keep five', () => {
    const tiles = six().map(item => item.ordinal === 3 ? { ...item, checked: false } : item);
    const results = askSetGridResults(tiles);
    expect(results.keepAllTileIds).toEqual(['tile-1', 'tile-2', 'tile-4', 'tile-5', 'tile-6']);
    expect(results.byRef.get('photo-3')).toMatchObject({ included: false, includable: true, afterUrl: 'blob:after-3' });
    // The count of drafts on the grid stays true: an unticked draft is still a draft.
    expect(askSetBarLine(results, 'warmer')).toBe('6 drafts · Warmer');
  });

  it('counts the drafts a filter hides, which Keep still takes', () => {
    const results = askSetGridResults(six());
    expect(askSetHiddenDrafts(results, ['photo-1', 'photo-2'])).toBe(4);
  });

  it('keeps the other drafts for Keep when this device could not draft one', () => {
    const tiles = [tile(1), tile(2, { status: 'error', afterUrl: null, checked: false, prepRetry: true }), tile(3)];
    const results = askSetGridResults(tiles, false);
    expect(results.byRef.get('photo-2')).toMatchObject({ state: 'none', note: 'failed', includable: false });
    expect(results.keepAllTileIds).toEqual(['tile-1', 'tile-3']);
  });

  it('carries a tile’s Keep refusal note to the grid tile in place of a plain Ready caption', () => {
    const reason = 'A set can’t crop this photo exactly as its draft shows. Open the photo to crop it.';
    const results = askSetGridResults([tile(1, { status: 'kept', checked: false }), tile(2, { note: reason, keepNote: reason })]);
    const refused = results.byRef.get('photo-2')!;
    expect(refused.keepNote).toEqual({ short: 'Open to crop', full: reason });
    expect(askSetTileWord(refused, 'Ready')).toBe('Open to crop · #2');
    const solo = askSetGridResults([tile(1, { note: reason, keepNote: reason })]).byRef.get('photo-1')!;
    expect(askSetTileWord(solo, 'Ready')).toBe('Open to crop');
    const cleared = askSetGridResults([tile(2, { note: 'Warmer', keepNote: reason })]).byRef.get('photo-2')!;
    expect(cleared.keepNote).toBeUndefined();
    expect(askSetTileWord(cleared, 'Ready')).toBeUndefined();
  });
});

describe('the bar\'s Keep button', () => {
  it('keeps every draft when none is ticked, and only the ticked ones, by number, once some are', () => {
    const none = askSetGridResults(six().map(item => ({ ...item, checked: false })));
    expect(none.keepAllTileIds).toEqual([]);
    expect(askSetGridKeep(none)).toEqual({ label: 'Keep All', meaning: 'Keeps all 6 drafts, with one Undo each.', count: 6,
      tickFirst: ['tile-1', 'tile-2', 'tile-3', 'tile-4', 'tile-5', 'tile-6'] });
    const two = askSetGridResults(six().map(item => ({ ...item, checked: item.ordinal <= 2 })));
    expect(askSetGridKeep(two)).toEqual({ label: 'Keep 2 Selected', meaning: 'Keeps the 2 selected photos, with one Undo each.', count: 2, tickFirst: [] });
  });

  it('never ticks a draft a batch Keep cannot take, and refuses only when there is none', () => {
    const results = askSetGridResults([
      tile(1, { checked: false, busyAction: 'keep' as AskSetTileView['busyAction'] }),
      tile(2, { checked: false, smallerVersionAvailable: true }),
      tile(3, { checked: false, skipped: true }),
      tile(4, { checked: false }),
    ]);
    expect(askSetGridKeep(results).tickFirst).toEqual(['tile-4']);
    const refused = askSetGridKeep(askSetGridResults([tile(1, { checked: false, skipped: true })]));
    expect(refused).toMatchObject({ label: 'Keep All', count: 0, tickFirst: [] });
  });
});

describe('the bridge', () => {
  it('knows a project grid is on screen until every host releases it, and hands each project only its own set', () => {
    const first = hostAskSetGrid('project');
    const second = hostAskSetGrid('project');
    first();
    expect(askSetGridHosted('project')).toBe(true);
    second();
    expect(askSetGridHosted('project')).toBe(false);
    const publication = { projectId: 'project', tiles: [tile(1)] } as unknown as AskSetGridPublication;
    publishAskSetGrid(publication);
    expect(askSetGridFor('project')).toBe(publication);
    expect(askSetGridFor('other')).toBeNull();
    // The project page reads the results Ask mapped when it published, without importing Ask's mapping.
    expect(askSetGridResultsFor('project')?.byRef.get('photo-1')?.state).toBe('ready');
    expect(askSetGridResultsFor('other')).toBeNull();
    publishAskSetGrid(null);
    expect(askSetGridResultsFor('project')).toBeNull();
  });

  it('names the part of a request no draft holds, and nothing when all of it was drafted', () => {
    const line = ASK_SET_GRID_COPY.panelLine(10, 10, 'brighter');
    expect(ASK_SET_GRID_COPY.leftOut(line, 'remove my finger')).toContain('remove my finger');
    expect(ASK_SET_GRID_COPY.leftOut(line, null)).toBe(line);
  });
});
