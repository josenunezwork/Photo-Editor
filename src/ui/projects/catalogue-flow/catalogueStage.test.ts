import { describe, expect, it } from 'vitest';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { PROJECT_DELIVERY_LEDGER_COPY } from '@/ui/projects/projectDeliveryLedgerCopy';
import { resolveProjectWaitingPair, type ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueBandFillsPrimary, catalogueBandOffersExport, catalogueBandShown, catalogueStage, type CatalogueStageInputs } from './catalogueStage';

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
    ['live run', { waiting: live }, 'running', 'waiting', live.label],
    ['ready unkept, held drafts only', { waiting: ready }, 'ready', undefined, ready.label],
    ['needs a check', { waiting: checks, withLook: 8 }, 'checking', 'waiting', checks.label],
    ['all settled and not exported', { withLook: 11 }, 'settled', 'export', COPY.settled(14)],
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
    expect(catalogueStage({ ...base, waiting: live }).primary?.label).toBe(PROJECT_CARD_COPY.viewWaiting);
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
    expect(model.details).toEqual(['export-run', 'delivery']);
  });

  it('keeps the second waiting signal as the secondary line and in Details', () => {
    const model = catalogueStage({ ...base, waiting: fresh, secondaryWaiting: checks });
    expect(model.secondary).toBe(checks.label);
    expect(model.details).toEqual(['secondary-waiting']);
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
    expect(model.primary?.kind).toBe(stage === 'ready' ? 'keep-ready' : 'waiting');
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

  it('moves Review into Details as Full Review for finished results, and only for them', () => {
    expect(catalogueStage({ ...base, waiting: readyRun }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, waiting: ready }).details).toEqual(['full-review']);
    expect(catalogueStage({ ...base, waiting: checks }).details).toEqual([]);
    expect(catalogueStage({ ...base, waiting: live }).details).toEqual([]);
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
    expect(catalogueStage({ ...base, waiting: live, proposal: 'dismissed' }).primary?.kind).toBe('waiting');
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
