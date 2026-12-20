import { describe, expect, it } from 'vitest';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { PROJECT_DELIVERY_LEDGER_COPY } from '@/ui/projects/projectDeliveryLedgerCopy';
import { resolveProjectWaitingPair, type ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import {
  catalogueBandFillsPrimary, catalogueBandOffersExport, catalogueBandShown, catalogueStage, catalogueStageHidesCleanImport, catalogueStatusCounts, nextRunPace, runPaceLine, type CatalogueStageInputs,
} from './catalogueStage';
import { PROJECT_METHOD_RUNNING_COPY as RUN_COPY } from '@/ui/projects/project-methods-lazy/projectMethodRunningCopy';

const base: CatalogueStageInputs = {
  photoCount: 14,
  importing: null,
  importResult: null,
  exportRun: null,
  waiting: null,
  secondaryWaiting: null,
  cullWaiting: null,
  withLook: 0,
  delivery: null,
  canChooseLook: true,
};

const live: ProjectWaiting = { label: 'Preparing 3 of 11…', destination: { kind: 'review', jobId: 'run', section: 'progress' } };
const ready: ProjectWaiting = { label: '8 ready to keep', destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const stopped: ProjectWaiting = { label: 'Stopped at 4 of 11 · 2 ready', resumable: true, leftToProcess: 7,
  destination: { kind: 'review', jobId: 'run', section: 'stopped' } };
const checks: ProjectWaiting = { label: '3 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } };
const fresh: ProjectWaiting = { label: '3 photos waiting to try “White”',
  destination: { kind: 'new-photos', methodId: 'look', photoIds: ['a', 'b', 'c'], signature: 's', arrivals: false } };
const stale: ProjectWaiting = { label: '“White” was made with an earlier version of the editor',
  destination: { kind: 'stale-look', methodId: 'look' } };
const rejects: ProjectWaiting = { label: '2 rejects to review', destination: { kind: 'cull', flag: 'reject' } };
const current = { when: 'Just now', summary: 'ZIP requested · 8 photos', changed: 0 };

describe('catalogueStage: one stage, one primary', () => {
  const table: [string, Partial<CatalogueStageInputs>, string, string | undefined, string][] = [
    ['no photos', { photoCount: 0 }, 'empty', undefined, ''],
    ['importing', { photoCount: 3, importing: { label: 'Adding 3 of 14…', stopping: false, stopTitle: 'Stop adding' } }, 'importing', 'stop-import', 'Adding 3 of 14…'],
    ['a hub drop importing', { photoCount: 3, importing: { label: 'Adding 3 of 14 to “Walk”…', stopping: false } }, 'importing', undefined, 'Adding 3 of 14 to “Walk”…'],
    ['photos and no look', {}, 'no-look', undefined, COPY.noLookNext],
    ['live run', { waiting: live }, 'running', 'stop', COPY.runCount(3, 11)],
    ['ready unkept, held drafts only', { waiting: ready }, 'ready', undefined, ready.label],
    ['needs a check', { waiting: checks, withLook: 8 }, 'checking', 'waiting', checks.label],
    ['all settled and not exported', { withLook: 11 }, 'settled', 'export', COPY.settled(11)],
    ['exported with changes since', { withLook: 11, delivery: { ...current, changed: 3 } }, 'changed-since-export', 'export-changed', COPY.changedSince(3)],
    ['exported and current', { withLook: 11, delivery: current }, 'delivered', 'export', COPY.lastExport('Just now', current.summary)],
    ['exporting', { withLook: 11, exportRun: { pending: true, stopping: false, label: '3 of 8 photos processed', problem: false } }, 'exporting', 'stop-export', '3 of 8 photos processed'],
    ['export failed', { withLook: 11, exportRun: { pending: false, stopping: false, label: '1 photo to check', problem: true } }, 'export-problem', 'export', COPY.exportProblem],
    ['new photos', { waiting: fresh }, 'new-photos', 'waiting', fresh.label],
    ['stale look', { waiting: stale }, 'stale-look', 'waiting', stale.label],
    ['rejects to sort', { cullWaiting: rejects }, 'sorting', 'waiting', rejects.label],
  ];
  it.each(table)('%s', (_name, patch, stage, primary, headline) => {
    const model = catalogueStage({ ...base, ...patch });
    expect(model.stage).toBe(stage);
    expect(model.primary?.kind).toBe(primary);
    expect(model.headline).toBe(headline);
  });

  it('names the primary with the old strips’ labels', () => {
    expect(catalogueStage({ ...base, waiting: live }).primary?.label).toBe(COPY.stopRun);
    expect(catalogueStage({ ...base, waiting: stopped }).primary?.label).toBe(PROJECT_CARD_COPY.resumeOrReview);
    expect(catalogueStage({ ...base, waiting: fresh }).primary?.label).toBe(PROJECT_CARD_COPY.applyToPhotos(3));
    expect(catalogueStage({ ...base, waiting: stale }).primary?.label).toBe(PROJECT_CARD_COPY.retryStaleLook);
    const changed = catalogueStage({ ...base, delivery: { ...current, changed: 3 } }).primary;
    expect(changed?.label).toBe(PROJECT_DELIVERY_LEDGER_COPY.exportChanged(3));
    expect(changed?.kind === 'export-changed' && changed.ariaLabel).toBe(PROJECT_DELIVERY_LEDGER_COPY.exportChangedLabel(3));
  });

  it('points at the header button in the no-look stage instead of repeating it', () => {
    const model = catalogueStage({ ...base, firstRun: true });
    expect(model).toMatchObject({ stage: 'no-look', headline: COPY.noLookNext, secondary: COPY.noLookDetail, tone: 'active' });
    expect(model.primary).toBeUndefined();
    expect(model.headline).toContain('Looks…');
    expect(catalogueStage(base).tone).toBe('quiet');
    expect(catalogueStage({ ...base, firstRun: true, waiting: ready }).headline).toBe(ready.label);
  });

  it('says only the count when a look cannot start yet', () => {
    const model = catalogueStage({ ...base, photoCount: 2, canChooseLook: false });
    expect(model.primary).toBeUndefined();
    expect(model.headline).toBe(COPY.noLook(2));
  });

  it('hides the band only for an empty project with nothing to report', () => {
    expect(catalogueBandShown(catalogueStage({ ...base, photoCount: 0 }))).toBe(false);
    const refused = catalogueStage({ ...base, photoCount: 0, importResult: { needsLook: true } });
    expect(catalogueBandShown(refused)).toBe(true);
    expect(refused.headline).toBe(COPY.importNeedsLook);
    expect(refused.details).toEqual(['import']);
  });
});

describe('catalogueStage: priority', () => {
  it('an import in progress outranks everything, and an export outranks look work', () => {
    const all = { ...base, waiting: ready, delivery: { ...current, changed: 2 }, exportRun: { pending: true, stopping: false, label: 'x', problem: false } };
    expect(catalogueStage({ ...all, importing: { label: 'Adding…', stopping: true, stopTitle: 't' } })).toMatchObject({
      stage: 'importing', primary: { kind: 'stop-import', disabled: true } });
    expect(catalogueStage(all).stage).toBe('exporting');
  });

  it('look work outranks a finished export’s problems, sorting and the delivery ledger', () => {
    const model = catalogueStage({ ...base, waiting: checks, cullWaiting: rejects, withLook: 8,
      exportRun: { pending: false, stopping: false, label: 'x', problem: true }, delivery: { ...current, changed: 3 } });
    expect(model.stage).toBe('checking');
    expect(model.secondary).toBe(COPY.changedSince(3));
    expect(model.details).toEqual(['full-review', 'export-run', 'delivery']);
  });

  it('keeps the second waiting signal as the secondary line and in Details', () => {
    const model = catalogueStage({ ...base, waiting: fresh, secondaryWaiting: checks });
    expect(model.secondary).toBe(checks.label);
    expect(model.details).toEqual(['secondary-waiting']);
  });

  it('drops a plain import receipt from Details once a look has run, and keeps one that still has something to say', () => {
    const plain = { needsLook: false };
    // Before any look the receipt is the newest thing on the page.
    expect(catalogueStage({ ...base, importResult: plain }).details).toEqual(['import']);
    // Results on the grid, and after Keep: only the look's own details are left.
    expect(catalogueStage({ ...base, importResult: plain, waiting: ready }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, importResult: plain, waiting: checks }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, importResult: plain, withLook: 8 }).details).toEqual([]);
    // Skipped files or other diagnostics stay reachable, and so does an import still landing (its Stop is there).
    expect(catalogueStage({ ...base, importResult: { needsLook: true }, waiting: ready }).details).toEqual(['full-review', 'import']);
    expect(catalogueStage({ ...base, importResult: plain, withLook: 8, importing: { label: 'Adding 2 of 5…', stopping: false } }).details).toEqual(['import']);
    expect(catalogueStageHidesCleanImport(catalogueStage({ ...base, importResult: plain, proposal: 'showing' }))).toBe(true);
    expect(catalogueStageHidesCleanImport(catalogueStage({ ...base, importResult: plain, withLook: 8 }))).toBe(true);
    expect(catalogueStageHidesCleanImport(catalogueStage({ ...base, importResult: plain, waiting: ready }))).toBe(true);
    expect(catalogueStageHidesCleanImport(catalogueStage({ ...base, importResult: plain }))).toBe(false);
  });

  it('keeps import refusals and the export receipt reachable from Details', () => {
    const model = catalogueStage({ ...base, withLook: 8, importResult: { needsLook: true },
      exportRun: { pending: false, stopping: false, label: 'ok', problem: false }, delivery: current });
    expect(model.stage).toBe('delivered');
    expect(model.secondary).toBe(COPY.importNeedsLook);
    expect(model.details).toEqual(['import', 'export-run', 'delivery']);
  });

  it('says how many photos are left when a stopped run can resume', () => {
    expect(catalogueStage({ ...base, waiting: stopped }).secondary).toBe(PROJECT_CARD_COPY.leftToProcess(7));
  });

  // The waiting model's own priority rules (projectWaitingModel.test.ts) decide which signal leads; the band follows them.
  it.each([
    ['a live run occupies the band alone', { reviewWaiting: live, secondaryReviewWaiting: checks, staleWaiting: stale, visibleNewWaiting: fresh }, 'running', undefined],
    ['replaced originals lead a finished ready review', { reviewWaiting: ready, staleWaiting: null, visibleNewWaiting: fresh, replacedOnlyMode: true }, 'new-photos', ready.label],
    ['unkept ready leads new photos', { reviewWaiting: { ...ready, readyCount: 8 }, staleWaiting: null, visibleNewWaiting: fresh }, 'ready', COPY.nothingChangedYet],
    ['a stale look prompts retry before new photos', { reviewWaiting: null, staleWaiting: stale, visibleNewWaiting: fresh }, 'stale-look', undefined],
    ['new photos lead lingering checks, with checks beside them', { reviewWaiting: checks, staleWaiting: null, visibleNewWaiting: fresh }, 'new-photos', checks.label],
  ] as const)('%s', (_name, pairInputs, stage, secondary) => {
    const pair = resolveProjectWaitingPair(pairInputs);
    const model = catalogueStage({ ...base, waiting: pair.waiting, secondaryWaiting: pair.secondaryWaiting });
    expect(model.stage).toBe(stage);
    expect(model.secondary).toBe(secondary);
    expect(model.primary?.kind).toBe(stage === 'ready' ? 'keep-ready' : stage === 'running' ? 'stop' : 'waiting');
  });
});

describe('catalogueStage: checks and Keep All Ready on the page', () => {
  const readyRun: ProjectWaiting = { ...ready, readyCount: 8 };
  const checksRun: ProjectWaiting = { label: '3 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } };

  it('makes the ready stage one line and one Keep with the count, and no Review primary', () => {
    const model = catalogueStage({ ...base, waiting: readyRun, needYou: 3 });
    expect(model).toMatchObject({ stage: 'ready', headline: '8 ready · 3 need you', secondary: COPY.nothingChangedYet });
    expect(model.primary).toEqual({ kind: 'keep-ready', label: 'Keep 8', count: 8, jobId: 'run', review: readyRun });
    expect(COPY.results(192, 8)).toBe('192 ready · 8 need you');
    expect(COPY.keepReady(192)).toBe('Keep 192');
  });

  it('offers Keep whether or not the page can keep yet; the band holds it with the page’s refusal', () => {
    expect(catalogueStage({ ...base, waiting: readyRun }).primary?.kind).toBe('keep-ready');
    expect(catalogueStage({ ...base, waiting: readyRun, canKeepReady: false }).primary?.kind).toBe('keep-ready');
  });

  it('leaves the count of need-you photos out when there are none', () => {
    expect(catalogueStage({ ...base, waiting: readyRun }).headline).toBe('8 ready');
  });

  it('keeps Full Review in Details for every review stage (ready, checks, stopped, and live run)', () => {
    expect(catalogueStage({ ...base, waiting: readyRun }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, waiting: ready }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, waiting: checks }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, waiting: stopped }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, waiting: live }).details).toEqual(['run', 'full-review']);
  });

  it('gives held drafts alone no band button: they are pinned on the grid', () => {
    expect(catalogueStage({ ...base, waiting: ready }).primary).toBeUndefined();
  });

  it('stays on its old action for a stopped run Review can resume', () => {
    const stoppedRun: ProjectWaiting = { label: 'Stopped at 4 of 11 · 2 ready', resumable: true,
      destination: { kind: 'review', jobId: 'run', section: 'stopped' } };
    expect(catalogueStage({ ...base, waiting: stoppedRun, canKeepReady: true }).primary?.kind).toBe('waiting');
  });

  it('puts open checks on the grid, not as a link in the results line', () => {
    const model = catalogueStage({ ...base, waiting: readyRun, secondaryWaiting: checksRun, needYou: 3 });
    expect(model.secondaryChecks).toBeUndefined();
    expect(model.secondary).toBe(COPY.nothingChangedYet);
    expect(model.details).toEqual(['full-review', 'secondary-waiting']);
  });

  it('shows a running Keep All Ready with Stop ahead of the waiting line', () => {
    const model = catalogueStage({ ...base, waiting: readyRun, canKeepReady: true, keeping: { done: 3, total: 8, stopping: false } });
    expect(model).toMatchObject({ stage: 'keeping', headline: 'Keeping 3 of 8 · Working out the time left…', primary: { kind: 'stop-keep', disabled: false } });
    expect(catalogueStage({ ...base, waiting: readyRun, keeping: { done: 37, total: 300, stopping: false, pace: { perMinute: 12, secondsLeft: 1_315 } } })
      .headline).toBe('Keeping 37 of 300 · about 12 a minute · about 22 min left');
    expect(catalogueStage({ ...base, waiting: readyRun, keeping: { done: 3, total: 8, stopping: true } }))
      .toMatchObject({ headline: COPY.stoppingKeep, primary: { kind: 'stop-keep', disabled: true } });
  });
});

describe('catalogueStage: energy only while work runs', () => {
  it('carries a live run\'s measured share, and travels before the first photo settles', () => {
    expect(catalogueStage({ ...base, waiting: { ...live, progress: 3 / 11 } }).work).toEqual({ progress: 3 / 11 });
    expect(catalogueStage({ ...base, waiting: live }).work).toEqual({ progress: null });
  });

  it('carries a running Keep All Ready\'s share', () => {
    expect(catalogueStage({ ...base, waiting: { ...ready, readyCount: 8 }, canKeepReady: true, keeping: { done: 2, total: 8, stopping: false } }).work)
      .toEqual({ progress: 0.25 });
  });

  it('lights nothing at rest: ready, checks, stopped, new photos, the suggested look and a delivered project', () => {
    for (const inputs of [{ waiting: ready }, { waiting: checks }, { waiting: stopped }, { waiting: fresh }, { proposal: 'showing' as const },
      { delivery: current }, { withLook: 3 }]) expect(catalogueStage({ ...base, ...inputs }).work).toBeUndefined();
  });
});

describe('catalogueStage: the suggested look', () => {
  it('has no headline of its own while the suggestion shows, so the band steps aside', () => {
    const stage = catalogueStage({ ...base, proposal: 'showing' });
    expect(stage).toMatchObject({ stage: 'no-look', headline: '' });
    expect(stage.primary).toBeUndefined();
    expect(catalogueBandShown(stage)).toBe(false);
  });
  it('still shows a note or a cull follow-up beside the suggestion', () => {
    const noted = catalogueStage({ ...base, proposal: 'showing', importResult: { needsLook: true } });
    expect(noted).toMatchObject({ headline: '', secondary: COPY.importNeedsLook });
    expect(catalogueBandShown(noted)).toBe(true);
    const culled = catalogueStage({ ...base, proposal: 'showing', cullWaiting: rejects });
    expect(culled).toMatchObject({ headline: '', secondaryChecks: rejects });
    expect(catalogueBandShown(culled)).toBe(true);
  });
  it('offers the way back after Not Now', () => {
    const stage = catalogueStage({ ...base, proposal: 'dismissed' });
    expect(stage).toMatchObject({ stage: 'no-look', headline: COPY.noLook(14), primary: { kind: 'show-proposal', label: COPY.showProposal } });
  });
  it('is read only in the no-look stage', () => {
    expect(catalogueStage({ ...base, waiting: live, proposal: 'dismissed' }).primary?.kind).toBe('stop');
    expect(catalogueStage({ ...base, canChooseLook: false, proposal: 'showing' }).headline).toBe(COPY.noLook(14));
  });
});

describe('catalogueStage: one filled primary per page', () => {
  const cases: [string, Partial<CatalogueStageInputs>, { fills: boolean; export: boolean }][] = [
    ['settled, first export', { withLook: 14 }, { fills: true, export: true }],
    ['changed since export', { withLook: 14, delivery: { ...current, changed: 2 } }, { fills: true, export: true }],
    ['delivered, export again', { withLook: 14, delivery: current }, { fills: true, export: true }],
    ['export problem', { withLook: 14, exportRun: { pending: false, stopping: false, label: 'x', problem: true } }, { fills: true, export: true }],
    ['keep ready', { waiting: { ...ready, readyCount: 8 } }, { fills: true, export: false }],
    ['only checks left', { waiting: checks, withLook: 8 }, { fills: true, export: false }],
    ['held drafts only', { waiting: ready }, { fills: false, export: false }],
    ['no look', {}, { fills: false, export: false }],
    ['suggestion put away', { proposal: 'dismissed' }, { fills: false, export: false }],
    ['exporting', { exportRun: { pending: true, stopping: false, label: 'x', problem: false } }, { fills: false, export: false }],
    ['importing', { importing: { label: 'x', stopping: false, stopTitle: 't' } }, { fills: false, export: false }],
    ['no photos', { photoCount: 0 }, { fills: false, export: false }],
  ];
  it.each(cases)('%s', (_name, inputs, expected) => {
    const stage = catalogueStage({ ...base, ...inputs });
    expect(catalogueBandFillsPrimary(stage)).toBe(expected.fills);
    expect(catalogueBandOffersExport(stage)).toBe(expected.export);
  });
});

describe('catalogueStage: the band is the running screen', () => {
  const run = { ready: 31, held: 6, stopping: false, done: 40, total: 120 };
  const running: ProjectWaiting = { ...live, label: 'Preparing 40 of 120…', progress: 40 / 120 };

  it('counts, splits ready from need-you, lights the mark and offers Stop instead of a way into Review', () => {
    const model = catalogueStage({ ...base, waiting: running, run });
    expect(model).toMatchObject({
      stage: 'running', headline: COPY.runCount(40, 120), secondary: '31 ready · 6 need you',
      primary: { kind: 'stop', label: COPY.stopRun, disabled: false, jobId: 'run' },
      work: { progress: 40 / 120 }, split: { ready: 31, held: 6, done: 40, total: 120 },
    });
    expect(model.details).toEqual(['run', 'full-review']);
    expect(catalogueBandFillsPrimary(model)).toBe(false);
  });

  it('says it is stopping and holds Stop once a stop was asked for', () => {
    expect(catalogueStage({ ...base, waiting: running, run: { ...run, stopping: true } }))
      .toMatchObject({ headline: COPY.stoppingRun, primary: { kind: 'stop', disabled: true }, split: { ready: 31, held: 6 } });
  });

  it('reads the count from the waiting words and the pinned photos as held when the page hands over no counts, claiming nothing ready', () => {
    const model = catalogueStage({ ...base, waiting: running, needYou: 4 });
    expect(model.split).toEqual({ ready: 0, held: 4, done: 40, total: 120 });
    expect(model).toMatchObject({ headline: COPY.runCount(40, 120), secondary: '4 need you' });
    expect(catalogueStage({ ...base, waiting: live }).secondary).toBeUndefined();
  });

  it('never lets the split exceed what has finished', () => {
    expect(catalogueStage({ ...base, waiting: running, run: { ready: 90, held: 60, stopping: false, done: 40, total: 120 } }).split)
      .toEqual({ ready: 0, held: 40, done: 40, total: 120 });
  });
});

describe('runPaceLine: nothing until there is a number', () => {
  it('is empty before the first pace, never the estimating sentence', () => {
    expect(runPaceLine(null, 2, 40, false)).toBe('');
    expect(runPaceLine(nextRunPace(nextRunPace(null, 2, 0), 3, 1_000), 3, 40, false)).toBe('');
    expect(runPaceLine(null, 2, 40, false)).not.toBe(RUN_COPY.estimating);
  });

  it('says the pace once three photos settle, the start before the first and the end when too few remain', () => {
    let pace = nextRunPace(null, 10, 0);
    for (const [at, completed] of [[1_000, 11], [1_200, 12], [1_400, 13], [1_600, 14]] as const) pace = nextRunPace(pace, completed, at);
    expect(runPaceLine(pace, 14, 300, false)).toBe(RUN_COPY.pace(300, 57.2));
    expect(runPaceLine(null, 0, 40, false)).toBe(RUN_COPY.starting);
    expect(runPaceLine(null, 38, 40, false)).toBe(RUN_COPY.almostDone);
    expect(runPaceLine(null, 2, 40, true)).toBe(RUN_COPY.stillOnNext);
  });
});

describe('catalogueStage and catalogueStatusCounts: kept so far and all settled', () => {
  it('keeps "nothing in the project has changed yet" when nothing was kept (with or without held or left-as-they-were)', () => {
    expect(catalogueStage({ ...base, photoCount: 9, waiting: { ...ready, readyCount: 9 }, needYou: 0, keptCount: 0 }))
      .toMatchObject({ stage: 'ready', headline: '9 ready', secondary: COPY.nothingChangedYet });
    expect(catalogueStage({ ...base, photoCount: 9, waiting: { ...ready, readyCount: 3 }, needYou: 6, keptCount: 0 }))
      .toMatchObject({ stage: 'ready', headline: '3 ready · 6 need you', secondary: COPY.nothingChangedYet });
    expect(catalogueStage({ ...base, photoCount: 9, waiting: { ...ready, readyCount: 3 }, needYou: 3, keptCount: 0, leftAsTheyWere: 3 }))
      .toMatchObject({ stage: 'ready', headline: '3 ready · 3 need you', secondary: COPY.nothingChangedYet });
  });

  it('shows "kept so far" instead of "nothing in the project has changed yet" once any photo is kept', () => {
    expect(catalogueStage({ ...base, photoCount: 9, withLook: 0, waiting: { ...ready, readyCount: 3 }, needYou: 3, keptCount: 3 }))
      .toMatchObject({ stage: 'ready', headline: '3 ready · 3 need you', secondary: '3 kept so far' });
    expect(catalogueStage({ ...base, photoCount: 6, waiting: { ...ready, readyCount: 3 }, needYou: 0, keptCount: 3 }))
      .toMatchObject({ stage: 'ready', headline: '3 ready', secondary: '3 kept so far' });
    expect(catalogueStage({ ...base, photoCount: 7, waiting: { ...ready, readyCount: 3 }, needYou: 1, keptCount: 3 }))
      .toMatchObject({ stage: 'ready', headline: '3 ready · 1 needs you', secondary: '3 kept so far' });
    expect(catalogueStage({ ...base, photoCount: 9, waiting: checks, needYou: 3, keptCount: 6 }))
      .toMatchObject({ stage: 'checking', headline: '3 need you', secondary: '6 kept so far' });
    expect(catalogueStage({ ...base, photoCount: 13, waiting: ready, run: { ready: 8, held: 3, stopping: false, measured: 5 }, needYou: 3, keptCount: 2 }))
      .toMatchObject({ stage: 'ready', headline: '8 drafts · 5 measured at full size · 3 need you', secondary: '2 kept so far' });
  });

  it('shows "All N settled" with non-zero breakdown clauses, even when withLook is 0', () => {
    expect(catalogueStage({ ...base, photoCount: 9, withLook: 6, keptCount: 6, leftAsTheyWere: 3 }))
      .toMatchObject({ stage: 'settled', headline: 'All 9 settled', secondary: '6 kept, 3 left as they were' });
    expect(catalogueStage({ ...base, photoCount: 9, withLook: 9, keptCount: 9, leftAsTheyWere: 0 }))
      .toMatchObject({ stage: 'settled', headline: 'All 9 settled', secondary: '9 kept' });
    expect(catalogueStage({ ...base, photoCount: 9, withLook: 0, keptCount: 0, leftAsTheyWere: 9 }))
      .toMatchObject({ stage: 'settled', headline: 'All 9 settled', secondary: '9 left as they were' });
    expect(catalogueStage({ ...base, photoCount: 9, withLook: 0, keptCount: 6, leftAsTheyWere: 3 }))
      .toMatchObject({ stage: 'settled', headline: 'All 9 settled', secondary: '6 kept, 3 left as they were' });
    // Suppresses a pending proposal once all photos are settled without a Look keep.
    expect(catalogueStage({ ...base, photoCount: 9, withLook: 0, keptCount: 0, leftAsTheyWere: 9, proposal: 'showing' }))
      .toMatchObject({ stage: 'settled', headline: 'All 9 settled', secondary: '9 left as they were' });
    // Does not claim all settled when photos are left alone or set aside.
    expect(catalogueStage({ ...base, photoCount: 6, withLook: 5, keptCount: 5, leftAlone: 1 }))
      .toMatchObject({ stage: 'settled', headline: '5 photos kept, not exported yet', secondary: '1 left alone' });
    expect(catalogueStage({ ...base, photoCount: 4, withLook: 3, keptCount: 3, setAside: 1 }))
      .toMatchObject({ stage: 'settled', headline: '3 photos kept, not exported yet' });
  });

  it('derives kept and leftAsTheyWere from resolved states, Fix kinds, versions, hasRun, and leftAloneIds', () => {
    const photos = [
      { id: 'k', hasEarlierVersion: true },
      { id: 'fa', hasEarlierVersion: true },
      { id: 'fh', hasEarlierVersion: false },
      { id: 'fo', hasEarlierVersion: false },
      { id: 'fl', hasEarlierVersion: false },
      { id: 'fv', hasEarlierVersion: true },
      { id: 'fn', hasEarlierVersion: false },
      { id: 'r', hasEarlierVersion: true },
      { id: 'c', hasEarlierVersion: true },
      { id: 'h', hasEarlierVersion: true },
      { id: 'v', hasEarlierVersion: true },
      { id: 'la', hasEarlierVersion: true },
    ];
    const resolvedStates = new Map([
      ['k', 'kept' as const],
      ['fa', 'fixed' as const],
      ['fh', 'fixed' as const],
      ['fo', 'fixed' as const],
      ['fl', 'fixed' as const],
      ['fv', 'fixed' as const],
      ['fn', 'fixed' as const],
      ['r', 'ready' as const],
      ['c', 'needs-check' as const],
      ['h', 'held' as const],
      ['v', 'none' as const],
      ['la', 'kept' as const],
    ]);
    const fixKinds = new Map([
      ['fa', 'ask' as const],
      ['fh', 'by-hand' as const],
      ['fo', 'original' as const],
      ['fl', 'left-out' as const],
    ]);
    expect(catalogueStatusCounts({ photos, resolvedStates, fixKinds, hasRun: true, leftAloneIds: new Set(['la']) }))
      .toEqual({ kept: 5, leftAsTheyWere: 3 });
    // Before any Look run, a manual V2 photo with state 'none' stays out of kept so the project stays in no-look.
    expect(catalogueStatusCounts({
      photos: [{ id: 'manual', hasEarlierVersion: true }],
      resolvedStates: new Map([['manual', 'none']]),
      fixKinds: new Map(),
      hasRun: false,
    })).toEqual({ kept: 0, leftAsTheyWere: 0 });
  });
});
