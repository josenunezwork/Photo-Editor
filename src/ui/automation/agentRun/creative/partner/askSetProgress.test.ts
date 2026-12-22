import { describe, expect, it } from 'vitest';
import { ASK_SET_REVIEW_COPY as COPY } from './askSetReviewCopy';
import { CATALOGUE_LOOK_PROPOSAL_COPY as LOOK_COPY } from '@/ui/projects/catalogue-flow/catalogueLookProposalCopy';
import { ASK_SET_GRID_COPY } from '@/ui/projects/askSetGridCopy';
import { askSetPreparedCount, askSetProgress, askSetRanOnDevice, askSetTileRun, askSetTileRuns, countAskSetOutcomes } from './askSetProgress';
import type { AskSetTileView } from './useAskSetController';

function view(statuses: AskSetTileView['status'][], preparing = true) {
  return { preparing, keepingAll: false, keepProgress: null,
    tiles: statuses.map(status => ({ status, afterUrl: status === 'ready' ? 'blob:preview' : null,
      skipped: false, isReferenceSource: false, matteConfidence: 'high' as AskSetTileView['matteConfidence'],
      checked: status === 'ready', busyAction: null })) };
}

describe('set progress', () => {
  it('counts actual tiles rather than an old preparation counter', () => {
    expect(askSetProgress(view(['ready', 'ready', 'preparing']))).toBe(COPY.preparingProgress(2, 3));
  });
  it('shows ready once every tile settles, including when a preparation flag arrives late', () => {
    expect(askSetProgress(view(['ready', 'ready', 'ready']))).toBe('3 drafts · 3 selected to keep');
    expect(askSetProgress(view(['ready', 'error'], false))).toBe('1 draft · 1 selected to keep · 1 unavailable');
  });
  it('says the look model is downloading before the first photo is prepared, and nothing once it is cached or a photo is in', () => {
    const download = { loaded: 88_000_000, total: 176_000_000 };
    expect(askSetProgress(view(['preparing', 'preparing']), download)).toBe('Downloading the look model (176 MB, once)… 50%');
    expect(askSetProgress(view([]), download)).toBe(LOOK_COPY.downloadingModel(download));
    expect(askSetProgress(view(['preparing', 'preparing']), null)).toBe(COPY.preparingProgress(0, 2));
    expect(askSetProgress(view(['preparing', 'preparing']))).toBe(COPY.preparingProgress(0, 2));
    expect(askSetProgress(view(['ready', 'preparing']), download)).toBe(COPY.preparingProgress(1, 2));
    expect(askSetProgress(view(['ready', 'ready'], false), download)).toBe('2 drafts · 2 selected to keep');
  });
});

it('counts the visible draft and publication states independently', () => {
  const [ready] = view(['ready']).tiles;
  if (!ready) throw new Error('Expected ready tile');
  const tiles = [
    ready,
    { ...ready, matteConfidence: 'low' as const, checked: false, subjectReview: 'check-edges' as const },
    { ...ready, afterUrl: null, subjectReview: 'scene-photo' as const },
    { ...ready, skipped: true },
    { ...ready, afterUrl: null, noChange: true },
    { ...ready, status: 'kept' as const },
    { ...ready, smallerVersionAvailable: true },
  ];
  const counts = countAskSetOutcomes(tiles);
  expect(counts).toEqual({
    total: 7, drafts: 3, eligible: 1, edgeChecks: 1, subjectChoices: 0, scenes: 1,
    skipped: 1, unchanged: 1, kept: 1, unavailable: 0, waitingOnAnswer: 0, withEngine: 0,
  });
  expect(askSetProgress({ tiles, preparing: false, keepingAll: false, keepProgress: null })).toBe(COPY.outcomeCounts(counts));
});

it('counts a skipped error photo once, as skipped, and an unskipped one as unavailable', () => {
  const [ready, error] = view(['ready', 'error'], false).tiles;
  if (!ready || !error) throw new Error('Expected tiles');
  const skippedView = { tiles: [ready, { ...error, skipped: true }], preparing: false, keepingAll: false, keepProgress: null };
  const skipped = countAskSetOutcomes(skippedView.tiles);
  expect(skipped.unavailable).toBe(0);
  expect(skipped.skipped).toBe(1);
  const line = askSetProgress(skippedView);
  expect(line).toContain('1 skipped');
  expect(line).not.toContain('unavailable');
  const open = countAskSetOutcomes([ready, error]);
  expect(open.unavailable).toBe(1);
  expect(open.skipped).toBe(0);
});

describe('review grid runs', () => {
  const base = { status: 'ready' as AskSetTileView['status'], afterUrl: 'blob:after', skipped: false, isReferenceSource: false,
    subjectReview: undefined, matteConfidence: 'high' as AskSetTileView['matteConfidence'], noChange: false,
    engineTaskOpen: false, engineQuestion: undefined, engineWholePhotoQuestion: undefined };
  const tile = (id: string, over: Partial<AskSetTileView> = {}) => ({ ...base, id, ...over }) as Parameters<typeof askSetTileRun>[0];

  it('puts every photo that needs the person first and every finished one last', () => {
    expect(askSetTileRun(tile('a'))).toBe('ready');
    expect(askSetTileRun(tile('a', { status: 'preparing', afterUrl: null }))).toBe('ready');
    expect(askSetTileRun(tile('a', { matteConfidence: 'low' }))).toBe('need');
    expect(askSetTileRun(tile('a', { subjectReview: 'choose-product' }))).toBe('need');
    expect(askSetTileRun(tile('a', { subjectReview: 'scene-photo' }))).toBe('need');
    expect(askSetTileRun(tile('a', { status: 'error', afterUrl: null }))).toBe('need');
    expect(askSetTileRun(tile('a', { status: 'needs-engine', afterUrl: null, engineQuestion: { text: 'Which?' } as AskSetTileView['engineQuestion'] }))).toBe('need');
    const queued = tile('q', { status: 'needs-engine', afterUrl: null });
    expect(askSetTileRun(queued)).toBe('ready');
    expect(askSetTileRun(queued, new Set(['q']))).toBe('need');
    expect(askSetTileRun(queued, undefined, new Set(['q']))).toBe('need');
    expect(askSetTileRun({ ...queued, engineTaskOpen: true }, new Set(['q']))).toBe('ready');
    expect(askSetTileRun(tile('a', { status: 'kept' }))).toBe('done');
    expect(askSetTileRun(tile('a', { status: 'undone' }))).toBe('done');
    expect(askSetTileRun(tile('a', { skipped: true, matteConfidence: 'low' }))).toBe('done');
    expect(askSetTileRun(tile('a', { isReferenceSource: true }))).toBe('done');
    expect(askSetTileRun(tile('a', { noChange: true }))).toBe('done');
  });

  it('keeps photo order inside each run and leaves empty runs out', () => {
    const runs = askSetTileRuns([tile('1'), tile('2', { status: 'kept' }), tile('3', { matteConfidence: 'low' }), tile('4'), tile('5', { status: 'error', afterUrl: null })]);
    expect(runs.map(run => [run.run, run.tiles.map(item => item.id)])).toEqual([['need', ['3', '5']], ['ready', ['1', '4']], ['done', ['2']]]);
    expect(askSetTileRuns([tile('1'), tile('2')]).map(run => run.run)).toEqual(['ready']);
  });
});

it('the review, the thread and the grid’s bar say one line over one count', () => {
  const tiles = view(['ready', 'needs-engine', 'preparing']);
  expect(askSetProgress(tiles)).toBe('Making drafts: 2 of 3…');
  expect(ASK_SET_GRID_COPY.preparing(askSetPreparedCount(tiles.tiles), tiles.tiles.length)).toBe(askSetProgress(tiles));
});

it('says a set ran on this device only while nothing of it can have gone to the image engine', () => {
  type Set = Parameters<typeof askSetRanOnDevice>[0];
  const intent = { engineStepWords: null } as NonNullable<Set['intent']>;
  const tile = { status: 'ready' } as Set['tiles'][number];
  const local: Set = { intent, engineStarted: false, engineRunning: false, engineSpend: null, engineSpendUnavailable: false, tiles: [tile] };
  expect(askSetRanOnDevice(local)).toBe(true);
  const sent: Partial<Set>[] = [
    { intent: null }, { intent: { ...intent, engineStepWords: 'remove the logo' } }, { engineStarted: true }, { engineRunning: true }, { engineSpendUnavailable: true },
    { tiles: [tile, { ...tile, status: 'needs-engine' }] }, { tiles: [{ ...tile, engineDraft: true }] }, { tiles: [{ ...tile, engineTaskOpen: true }] },
  ];
  for (const change of sent) expect(askSetRanOnDevice({ ...local, ...change })).toBe(false);
});
