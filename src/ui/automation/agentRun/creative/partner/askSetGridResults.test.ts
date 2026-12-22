import { afterEach, describe, expect, it } from 'vitest';
import { ASK_SET_GRID_COPY } from './askSetCopy';
import {
  askSetBarLine,
  askSetGridFor,
  askSetGridHosted,
  askSetGridKeep,
  askSetGridOrder,
  askSetGridResults,
  askSetNeedsPanel,
  hostAskSetGrid,
  publishAskSetGrid,
  type AskSetGridPublication,
} from './askSetGridResults';
import { askSetGridResultsFor, askSetHiddenDrafts, askSetTileWord, inShownGridOrder } from '@/ui/projects/askSetGridBridge';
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
  it('maps six set drafts to six tile results with their ticks, and the bar reads "6 drafts · Warmer"', () => {
    const results = askSetGridResults(six());
    expect(results.byRef.size).toBe(6);
    for (const n of [1, 2, 3, 4, 5, 6]) {
      expect(results.byRef.get(`photo-${n}`)).toMatchObject({ tileId: `tile-${n}`, number: n, afterUrl: `blob:after-${n}`, included: true, includable: true, state: 'ready' });
    }
    expect(results.drafts).toBe(6);
    expect(askSetBarLine(results, 'warmer')).toBe('6 drafts · Warmer');
    expect(results.keepAllTileIds).toHaveLength(6);
  });

  it('un-ticking one draft makes Keep All keep five', () => {
    const tiles = six().map(item => item.ordinal === 3 ? { ...item, checked: false } : item);
    const results = askSetGridResults(tiles);
    expect(results.keepAllTileIds).toEqual(['tile-1', 'tile-2', 'tile-4', 'tile-5', 'tile-6']);
    expect(results.byRef.get('photo-3')).toMatchObject({ included: false, includable: true, afterUrl: 'blob:after-3' });
    // The count of drafts on the grid stays true: an unticked draft is still a draft.
    expect(askSetBarLine(results, 'warmer')).toBe('6 drafts · Warmer');
  });

  it('a kept photo is kept, a skipped or unchanged photo has no draft, and a tab photo has no tile', () => {
    const results = askSetGridResults([
      tile(1, { status: 'kept', afterUrl: null, checked: false }),
      tile(2, { skipped: true, checked: false }),
      tile(3, { noChange: true, afterUrl: null, checked: false }),
      tile(4, { projectRefId: null }),
      tile(5),
    ]);
    expect(results.byRef.get('photo-1')).toMatchObject({ state: 'kept', afterUrl: null, included: false });
    expect(results.byRef.get('photo-2')).toMatchObject({ state: 'none', afterUrl: null, included: false, includable: false });
    expect(results.byRef.get('photo-3')).toMatchObject({ state: 'none', afterUrl: null });
    expect(results.byRef.has('photo-4')).toBe(false);
    expect(results.drafts).toBe(1);
    expect(results.kept).toBe(1);
    expect(askSetBarLine({ drafts: 0, kept: 6 }, 'warmer')).toBe('6 kept · Warmer');
  });

  it('orders the grid through the shared result order: drafts first, in the grid\'s own order, never the set\'s', () => {
    const tiles = [tile(1, { projectRefId: 'c' }), tile(2, { projectRefId: 'a' })];
    const order = askSetGridOrder(['a', 'b', 'c'], id => id, tiles, askSetGridResults(tiles));
    expect(order.order).toEqual(['a', 'c', 'b']);
    // Drafts on every photo leave the grid exactly as the person sorted it.
    const all = [tile(1, { projectRefId: 'c' }), tile(2, { projectRefId: 'a' }), tile(3, { projectRefId: 'b' })];
    expect(askSetGridOrder(['a', 'b', 'c'], id => id, all, askSetGridResults(all)).order).toEqual(['a', 'b', 'c']);
    expect(order.pinned).toEqual([]);
  });

  it('leaves an unchanged, skipped or reference photo in its place and says why it has no draft', () => {
    const tiles = [tile(1, { noChange: true }), tile(2), tile(3, { skipped: true }), tile(4, { isReferenceSource: true })];
    const results = askSetGridResults(tiles);
    expect([1, 2, 3, 4].map(n => results.byRef.get(`photo-${n}`)?.note)).toEqual(['unchanged', null, 'skipped', 'reference']);
    expect(results.drafts).toBe(1);
    const ids = ['photo-0', 'photo-1', 'photo-2', 'photo-3', 'photo-4'];
    expect(askSetGridOrder(ids, id => id, tiles, results).order).toEqual(['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-0']);
  });

  it('counts the drafts a filter hides, which Keep still takes', () => {
    const results = askSetGridResults(six());
    expect(askSetHiddenDrafts(results, ['photo-1', 'photo-2'])).toBe(4);
    expect(askSetBarLine(results, 'warmer', 4)).toBe('6 drafts · Warmer · 4 not shown');
  });

  it('numbers photos as the grid shows them, the hidden ones after', () => {
    const photos = ['a', 'b', 'c', 'd'].map(id => ({ id }));
    expect(inShownGridOrder(photos, ['d', 'b']).map(photo => photo.id)).toEqual(['d', 'b', 'a', 'c']);
    expect(inShownGridOrder(photos, null)).toBe(photos);
  });

  it('keeps the set in Ask while it needs the engine, a product choice or the 100% view', () => {
    const base = { tiles: six(), inspection: null, engineRunning: false, engineStarted: false };
    expect(askSetNeedsPanel(base)).toBe(false);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { status: 'needs-engine' })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { subjectReview: 'choose-product' })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, engineStarted: true })).toBe(true);
  });

  it('opens Ask review when any active photo needs edge checks, scene review, an engine or Keep retry, or a smaller-version keep', () => {
    const base = { tiles: six(), inspection: null, engineRunning: false, engineStarted: false };
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { subjectReview: 'check-edges', checked: false })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { matteConfidence: 'low', checked: false })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { subjectReview: 'scene-photo', afterUrl: null, checked: false })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { status: 'error', checked: false })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { smallerVersionAvailable: true })] })).toBe(true);
  });

  it('keeps the other drafts on their tiles when this device could not draft one, and marks that tile', () => {
    const tiles = [tile(1), tile(2, { status: 'error', afterUrl: null, checked: false, prepRetry: true }), tile(3)];
    expect(askSetNeedsPanel({ tiles, inspection: null, engineRunning: false, engineStarted: false })).toBe(false);
    const results = askSetGridResults(tiles, false);
    expect(results.byRef.get('photo-2')).toMatchObject({ state: 'none', note: 'failed', tileId: 'tile-2', includable: false });
    expect(results.drafts).toBe(2);
    expect(ASK_SET_GRID_COPY.panelLine(2, 3, 'warmer', { failed: 1 })).toMatch(/1 photo couldn’t be drafted\. Try Again is on its tile\.$/u);
    // Tried again after the set is drafted, the photo says so itself; while the whole set is drafted the bar's count does.
    const again = [tile(1), tile(2, { status: 'preparing', afterUrl: null, checked: false })];
    expect(askSetGridResults(again, false).byRef.get('photo-2')?.note).toBe('making');
    expect(askSetGridResults(again, true).byRef.get('photo-2')?.note).toBeNull();
  });

  it('says per tile where a crop sits, and why a straighten made no draft', () => {
    const { byRef } = askSetGridResults([tile(1, { cropPlacement: 'product' }), tile(2, { cropPlacement: 'center' }), tile(3, { noChange: true, afterUrl: null, noLine: true })]);
    expect(askSetTileWord(byRef.get('photo-1')!, 'Ready')).toBe('Ready · #1 · on product');
    expect(askSetTileWord(byRef.get('photo-2')!, 'Ready')).toBe('Ready · #2 · centered');
    expect(askSetTileWord(byRef.get('photo-3')!, null)).toBe('No clear line · #3');
    // A set of one has no number: only what its plain state word would not say is added.
    expect(askSetTileWord({ number: null, note: null, crop: null }, 'Ready')).toBeUndefined();
    expect(askSetTileWord({ number: null, note: null, crop: 'product' }, 'Ready')).toBe('Ready · on product');
  });

  it('keeps clean sets on the grid, including skipped, kept, or reference photos carrying review flags', () => {
    const base = { tiles: six(), inspection: null, engineRunning: false, engineStarted: false };
    expect(askSetNeedsPanel({ ...base, tiles: six().map(item => ({ ...item, matteConfidence: 'high', subjectReview: null })) })).toBe(false);
    expect(askSetNeedsPanel({
      ...base,
      tiles: [
        tile(1, { skipped: true, subjectReview: 'check-edges', matteConfidence: 'low', checked: false }),
        tile(2, { skipped: true, subjectReview: 'scene-photo', afterUrl: null, checked: false }),
        tile(3, { skipped: true, status: 'error', afterUrl: null, checked: false }),
        tile(4, { skipped: true, smallerVersionAvailable: true, checked: false }),
        tile(5, { status: 'kept', subjectReview: 'check-edges', matteConfidence: 'low', smallerVersionAvailable: true, checked: false }),
        tile(6, { isReferenceSource: true, matteConfidence: 'low', checked: false }),
      ],
    })).toBe(false);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { status: 'kept', engineDraft: true, checked: false })] })).toBe(true);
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

describe('the panel line', () => {
  it('names what was left alone, and the photo a match was made to', () => {
    expect(ASK_SET_GRID_COPY.panelLine(5, 6, 'brighter', { unchanged: ['Sparkling can'] })).toBe('Made 5 of 6 brighter. Sparkling can stayed the same.');
    expect(ASK_SET_GRID_COPY.panelLine(2, 6, 'matched brightness', { unchanged: ['a', 'b', 'c', 'd'], unmatched: true })).toBe('Made 2 of 6 drafts on the grid. The other 4 have no similar photo to match.');
    expect(ASK_SET_GRID_COPY.panelLine(5, 6, 'matched to reference', { reference: 'Ceramic mug' })).toBe('Matched 5 photos to Ceramic mug. Check them on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(0, 2, 'matched to reference', { reference: 'Ceramic mug', unchanged: ['Jar'] })).toBe('No drafts were made. The other photo already looks like Ceramic mug.');
  });

  it('says what was made in one line and points at the grid', () => {
    expect(ASK_SET_GRID_COPY.panelLine(6, 6, 'warmer')).toBe('Made all 6 warmer. Check them on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(1, 1, 'warmer')).toBe('Made it warmer. Check it on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(5, 6, 'warmer')).toBe('Made 5 of 6 warmer. Check them on the grid.');
    // A request is never quoted back: only a comparative finishes the sentence.
    expect(ASK_SET_GRID_COPY.panelLine(6, 6, 'White background')).toBe('Made 6 drafts on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(1, 1, 'light grey background')).toBe('Made 1 draft on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(4, 6, 'light grey background')).toBe('Made 4 of 6 drafts on the grid.');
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
});
