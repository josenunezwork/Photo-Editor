import { afterEach, describe, expect, it } from 'vitest';
import { ASK_SET_GRID_COPY } from './askSetCopy';
import {
  askSetBarLine,
  askSetGridFor,
  askSetGridHosted,
  askSetGridOrder,
  askSetGridResults,
  askSetNeedsPanel,
  hostAskSetGrid,
  publishAskSetGrid,
  type AskSetGridPublication,
} from './askSetGridResults';
import { askSetGridResultsFor } from '@/ui/projects/askSetGridBridge';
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
      expect(results.byRef.get(`photo-${n}`)).toMatchObject({ tileId: `tile-${n}`, afterUrl: `blob:after-${n}`, included: true, includable: true, state: 'ready' });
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

  it('orders the grid through the shared result order: drafts in set order first, the rest as the grid had them', () => {
    const tiles = [tile(1, { projectRefId: 'c' }), tile(2, { projectRefId: 'a' })];
    const order = askSetGridOrder(['a', 'b', 'c'], id => id, tiles, askSetGridResults(tiles));
    expect(order.order).toEqual(['c', 'a', 'b']);
    expect(order.pinned).toEqual([]);
  });

  it('keeps the set in Ask while it needs the engine, a product choice or the 100% view', () => {
    const base = { tiles: six(), inspection: null, engineRunning: false, engineStarted: false };
    expect(askSetNeedsPanel(base)).toBe(false);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { status: 'needs-engine' })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, tiles: [tile(1, { subjectReview: 'choose-product' })] })).toBe(true);
    expect(askSetNeedsPanel({ ...base, engineStarted: true })).toBe(true);
  });
});

describe('the panel line', () => {
  it('says what was made in one line and points at the grid', () => {
    expect(ASK_SET_GRID_COPY.panelLine(6, 6, 'warmer')).toBe('Made all 6 warmer. Check them on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(5, 6, 'warmer')).toBe('Made 5 of 6 warmer. Check them on the grid.');
    expect(ASK_SET_GRID_COPY.panelLine(6, 6, 'White background')).toBe('Made 6 drafts: white background. Check them on the grid.');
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
