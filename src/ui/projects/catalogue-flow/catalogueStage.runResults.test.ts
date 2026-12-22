import { describe, expect, it } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { CATALOGUE_BAND_COPY as COPY } from './catalogueBandCopy';
import { catalogueStage, type CatalogueStage, type CatalogueStageInputs, type CatalogueStageName } from './catalogueStage';

const base: CatalogueStageInputs = {
  photoCount: 200, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
};
const ready: ProjectWaiting = { label: '156 ready to keep', readyCount: 156, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const live: ProjectWaiting = { label: 'Preparing 3 of 11…', destination: { kind: 'review', jobId: 'run', section: 'progress' } };
const checks: ProjectWaiting = { label: '3 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } };
const fresh: ProjectWaiting = { label: '3 photos waiting to try “White”',
  destination: { kind: 'new-photos', methodId: 'look', photoIds: ['a', 'b', 'c'], signature: 's', arrivals: false } };
const stale: ProjectWaiting = { label: '“White” was made with an earlier version of the editor', destination: { kind: 'stale-look', methodId: 'look' } };
const rejects: ProjectWaiting = { label: '2 rejects to review', destination: { kind: 'cull', flag: 'reject' } };
const current = { when: 'Just now', summary: 'ZIP sent to Downloads · 8 photos', changed: 0 };
const run = (measured?: number) => ({ ready: 156, held: 8, stopping: false, ...(measured === undefined ? {} : { measured }) });

describe('catalogueStage: ready drafts still being measured at full size', () => {
  it('counts drafts and measured in the headline and keeps only the measured ones', () => {
    const model = catalogueStage({ ...base, waiting: ready, needYou: 8, run: run(91) });
    expect(model.stage).toBe('ready');
    expect(model.headline).toBe('156 drafts · 91 measured at full size · 8 need you');
    expect(model.secondary).toBe(COPY.nothingChangedYet);
    expect(model.primary).toMatchObject({ kind: 'keep-ready', count: 91, label: 'Keep 91', jobId: 'run' });
  });

  it('leaves who needs you out of the measuring line when no one does', () => {
    expect(catalogueStage({ ...base, waiting: ready, run: run(91) }).headline).toBe('156 drafts · 91 measured at full size');
  });

  it('reads as it does today once every draft is measured, and when no full-size count is given', () => {
    const today = catalogueStage({ ...base, waiting: ready, needYou: 8 });
    expect(today.headline).toBe('156 drafts ready · 8 need you');
    expect(today.primary).toMatchObject({ kind: 'keep-ready', count: 156, label: 'Keep 156' });
    expect(catalogueStage({ ...base, waiting: ready, needYou: 8, run: run(156) })).toEqual(today);
    expect(catalogueStage({ ...base, waiting: ready, needYou: 8, run: run() })).toEqual(today);
    expect(catalogueStage({ ...base, waiting: ready, needYou: 8, run: null })).toEqual(today);
  });

  it('has no Keep button, not a held one, while nothing has been measured', () => {
    const model = catalogueStage({ ...base, waiting: ready, needYou: 8, run: run(0) });
    expect(model.stage).toBe('ready');
    expect(model.headline).toBe('156 drafts · 0 measured at full size · 8 need you');
    expect(model.primary).toBeUndefined();
  });

  it('has no Keep button beside a finished export either while nothing has been measured', () => {
    const exported = { pending: false, stopping: false, label: 'Saved 8 photos', problem: false };
    expect(catalogueStage({ ...base, waiting: ready, run: run(0), exportRun: exported }).primary).toBeUndefined();
    expect(catalogueStage({ ...base, waiting: ready, run: run(91), exportRun: exported }).primary).toMatchObject({ kind: 'keep-ready', count: 91 });
  });

  it('does not read a full-size count on a live run', () => {
    const model = catalogueStage({ ...base, waiting: live, run: { ...run(1), done: 3, total: 11 } });
    expect(model.stage).toBe('running');
    expect(model.headline).toBe(COPY.runCount(3, 11));
  });
});

/** One way into every stage, keyed by the stage's name, so a new stage cannot be added without saying whether it exports. */
const EVERY_STAGE: Record<CatalogueStageName, Partial<CatalogueStageInputs>> = {
  empty: { photoCount: 0 },
  importing: { importing: { label: 'Adding 3 of 14…', stopping: false, stopTitle: 'Stop adding' } },
  exporting: { withLook: 11, exportRun: { pending: true, stopping: false, label: '3 of 8 photos processed', problem: false } },
  keeping: { waiting: ready, keeping: { done: 2, total: 8, stopping: false } },
  running: { waiting: live },
  ready: { waiting: ready },
  checking: { waiting: checks, withLook: 8 },
  'new-photos': { waiting: fresh },
  'stale-look': { waiting: stale },
  'export-problem': { withLook: 11, exportRun: { pending: false, stopping: false, label: '1 photo to check', problem: true } },
  sorting: { cullWaiting: rejects },
  'changed-since-export': { withLook: 11, delivery: { ...current, changed: 3 } },
  delivered: { withLook: 11, delivery: current },
  settled: { withLook: 11 },
  'no-look': {},
};
const stageNames = Object.keys(EVERY_STAGE) as CatalogueStageName[];
const exports = (model: CatalogueStage) => model.primary?.kind === 'export' || model.primary?.kind === 'export-changed';

describe('catalogueStage: a photo left alone is never exported without the line saying so', () => {
  it.each(stageNames)('%s: says so exactly when its button is an export', name => {
    const model = catalogueStage({ ...base, ...EVERY_STAGE[name], leftAlone: 36 });
    expect(model.stage).toBe(name);
    expect(model.secondary?.includes('36 left as they were') ?? false).toBe(exports(model));
  });

  it('covers the four stages that export', () => {
    const exporting = stageNames.filter(name => exports(catalogueStage({ ...base, ...EVERY_STAGE[name] })));
    expect(exporting.sort()).toEqual(['changed-since-export', 'delivered', 'export-problem', 'settled']);
  });

  it('leads the second line and keeps what the line already said', () => {
    expect(catalogueStage({ ...base, withLook: 11, leftAlone: 36 }).secondary).toBe('36 left as they were');
    expect(catalogueStage({ ...base, withLook: 11, leftAlone: 1 }).secondary).toBe('1 left as they were');
    expect(catalogueStage({ ...base, withLook: 11, delivery: current, leftAlone: 36 }).secondary).toBe(`36 left as they were · ${COPY.upToDate}`);
    expect(catalogueStage({ ...base, withLook: 11, delivery: { ...current, changed: 3 }, leftAlone: 36 }).secondary)
      .toBe(`36 left as they were · ${COPY.lastExport(current.when, current.summary)}`);
  });

  it.each(stageNames)('%s: says nothing about it when no photo is left alone', name => {
    const today = catalogueStage({ ...base, ...EVERY_STAGE[name] });
    expect(catalogueStage({ ...base, ...EVERY_STAGE[name], leftAlone: 0 })).toEqual(today);
    expect(today.secondary ?? '').not.toContain('no look.');
  });
});

describe('catalogueStage: Details leads with the run’s own sections', () => {
  const withSummary = (name: CatalogueStageName) => catalogueStage({ ...base, ...EVERY_STAGE[name], runSummary: true });

  it.each(stageNames)('%s: only while a run’s results are on the page or were just kept', name => {
    const model = withSummary(name);
    // Checks left after a Keep: the run's results were just kept, so Details still says what the run did.
    const expected = ['ready', 'keeping', 'checking', 'settled', 'delivered'].includes(name);
    expect(model.details.includes('this-run')).toBe(expected);
    expect(model.details.includes('not-looked-after')).toBe(expected);
    if (expected) expect(model.details.slice(0, 5)).toEqual(['this-run', 'remembered', 'spot-checks', 'not-looked-after', 'away']);
  });

  it('puts them above Full Review', () => {
    expect(withSummary('ready').details).toEqual(['this-run', 'remembered', 'spot-checks', 'not-looked-after', 'away', 'full-review']);
  });

  it.each(stageNames)('%s: names neither section unless the page says the run has results', name => {
    const model = catalogueStage({ ...base, ...EVERY_STAGE[name] });
    expect(model.details).not.toContain('this-run');
    expect(model.details).not.toContain('not-looked-after');
  });

  it('includes full-review in Details for checks, stopped, and live runs, and reflects pausing state', () => {
    const stopped: ProjectWaiting = { label: 'Stopped at 4 of 11', destination: { kind: 'review', jobId: 'run', section: 'stopped' } };
    expect(catalogueStage({ ...base, waiting: checks }).details).toContain('full-review');
    expect(catalogueStage({ ...base, waiting: stopped }).details).toContain('full-review');
    expect(catalogueStage({ ...base, waiting: live }).details).toEqual(['run', 'full-review']);
    const pausing = catalogueStage({ ...base, waiting: live, run: { ready: 2, held: 1, stopping: false, pausing: true, done: 3, total: 11 } });
    expect(pausing.headline).toBe(COPY.pausingRun);
    expect(pausing.primary).toMatchObject({ kind: 'stop', pausing: true, disabled: false });
  });
});
