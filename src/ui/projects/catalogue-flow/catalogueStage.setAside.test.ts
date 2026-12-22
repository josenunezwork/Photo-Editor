import { describe, expect, it, vi } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { catalogueBandFillsPrimary, catalogueStage, type CatalogueStageInputs, type CatalogueStageName } from './catalogueStage';

const base: CatalogueStageInputs = {
  photoCount: 200, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
};
const ready: ProjectWaiting = { label: '156 ready to keep', readyCount: 156, destination: { kind: 'review', jobId: 'run', section: 'ready' } };
/** The page's own counts: 155 ready, every one measured, 8 need you; the one set aside is in neither. */
const counted = { ...base, waiting: ready, needYou: 8, run: { ready: 155, held: 8, stopping: false, measured: 155 } };
const measuring = { ...base, waiting: ready, needYou: 8, run: { ready: 156, held: 8, stopping: false, measured: 91 } };

describe('catalogueStage: results the person set aside', () => {
  it('counts them on the line and keeps the ready ones only', () => {
    const model = catalogueStage({ ...counted, setAside: 1 });
    expect(model.stage).toBe('ready');
    expect(model.headline).toBe('155 drafts ready · 1 set aside · 8 need you');
    expect(model.secondary).toBe('nothing kept yet');
    expect(model.primary).toMatchObject({ kind: 'keep-ready', count: 155, label: 'Keep 155', jobId: 'run' });
  });

  it('counts them while drafts are still being measured', () => {
    expect(catalogueStage({ ...measuring, setAside: 1 }).headline).toBe('156 drafts · 91 measured at full size · 1 set aside · 8 need you');
  });

  it('reads exactly as today with none set aside', () => {
    expect(catalogueStage({ ...counted, setAside: 0 }).headline).toBe('155 drafts ready · 8 need you');
    expect(catalogueStage(counted).headline).toBe('155 drafts ready · 8 need you');
    expect(catalogueStage({ ...measuring, setAside: 0 }).headline).toBe('156 drafts · 91 measured at full size · 8 need you');
    expect(catalogueStage(measuring).headline).toBe('156 drafts · 91 measured at full size · 8 need you');
    expect(catalogueStage({ ...counted, setAside: 0 })).toEqual(catalogueStage(counted));
  });
});

describe('catalogueStage: a changed spot check asks for a look first', () => {
  it('makes Look Through the Rest the first button, with Keep beside it for the same count', () => {
    const model = catalogueStage({ ...counted, setAside: 1, lookFirst: true });
    expect(model.primary).toMatchObject({ kind: 'look-through', label: 'Look Through the Rest', jobId: 'run',
      keep: { label: 'Keep 155', count: 155, review: ready } });
    expect(catalogueBandFillsPrimary(model)).toBe(true);
  });

  it('has no button at all with no ready results', () => {
    expect(catalogueStage({ ...measuring, lookFirst: true, run: { ...measuring.run, measured: 0 } }).primary).toBeUndefined();
  });

  it('keeps Keep first without it', () => {
    expect(catalogueStage({ ...counted, lookFirst: false })).toEqual(catalogueStage(counted));
  });
});

describe('catalogueStage: the page’s own words for the line and for Keep', () => {
  it('changes Keep’s label and not its count', () => {
    const model = catalogueStage({ ...counted, keepLabel: n => `Keep and Save ${n.toString()}` });
    expect(model.primary).toMatchObject({ kind: 'keep-ready', label: 'Keep and Save 155', count: 155 });
    const look = catalogueStage({ ...counted, lookFirst: true, keepLabel: n => `Keep and Save ${n.toString()}` });
    expect(look.primary).toMatchObject({ kind: 'look-through', keep: { label: 'Keep and Save 155', count: 155 } });
  });

  it('hands the results line and its counts to the page and draws what it returns', () => {
    const resultsHeadline = vi.fn(() => 'the page’s line');
    const model = catalogueStage({ ...counted, setAside: 1, resultsHeadline });
    expect(resultsHeadline).toHaveBeenCalledWith({ line: '155 drafts ready · 1 set aside · 8 need you', ready: 155, measured: null, setAside: 1, needYou: 8 });
    expect(model.headline).toBe('the page’s line');
    catalogueStage({ ...measuring, resultsHeadline });
    expect(resultsHeadline).toHaveBeenLastCalledWith({ line: '156 drafts · 91 measured at full size · 8 need you', ready: 156, measured: 91, setAside: 0, needYou: 8 });
  });

  it('never asks for the line in a stage that draws none', () => {
    const resultsHeadline = vi.fn(() => 'x');
    for (const inputs of [base, { ...base, withLook: 5 }, { ...base, waiting: { ...ready, destination: { kind: 'review', jobId: 'run', section: 'progress' } } } as CatalogueStageInputs,
      { ...base, keeping: { done: 1, total: 5, stopping: false } }]) {
      catalogueStage({ ...inputs, resultsHeadline });
    }
    expect(resultsHeadline).not.toHaveBeenCalled();
  });
});

describe('catalogueStage: Details seats for spot checks and time away', () => {
  const EVERY: Record<CatalogueStageName, Partial<CatalogueStageInputs>> = {
    empty: { photoCount: 0 },
    importing: { importing: { label: 'Adding 3 of 14…', stopping: false } },
    exporting: { exportRun: { pending: true, stopping: false, label: 'Exporting…', problem: false } },
    keeping: { keeping: { done: 1, total: 5, stopping: false } },
    running: { waiting: { label: 'Preparing 3 of 11…', destination: { kind: 'review', jobId: 'run', section: 'progress' } } },
    ready: { waiting: ready },
    checking: { waiting: { label: '3 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } } },
    'new-photos': { waiting: { label: '3 waiting', destination: { kind: 'new-photos', methodId: 'look', photoIds: ['a'], signature: 's', arrivals: false } } },
    'stale-look': { waiting: { label: 'earlier', destination: { kind: 'stale-look', methodId: 'look' } } },
    'export-problem': { exportRun: { pending: false, stopping: false, label: 'Failed', problem: true } },
    sorting: { cullWaiting: { label: '2 rejects', destination: { kind: 'cull', flag: 'reject' } } },
    'changed-since-export': { delivery: { when: 'Just now', summary: 'ZIP', changed: 3 } },
    delivered: { delivery: { when: 'Just now', summary: 'ZIP', changed: 0 } },
    settled: { withLook: 5 },
    'no-look': {},
  };

  it.each(Object.keys(EVERY) as CatalogueStageName[])('%s', name => {
    const model = catalogueStage({ ...base, ...EVERY[name], runSummary: true });
    expect(model.stage).toBe(name);
    if (['ready', 'keeping', 'checking', 'settled', 'delivered'].includes(name)) {
      expect(model.details.slice(0, 5)).toEqual(['this-run', 'remembered', 'spot-checks', 'not-looked-after', 'away']);
    } else {
      expect(model.details).not.toContain('spot-checks');
      expect(model.details).not.toContain('away');
    }
  });
});
