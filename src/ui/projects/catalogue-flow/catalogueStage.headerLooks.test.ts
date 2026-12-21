import { describe, expect, it } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { catalogueBandFillsPrimary, catalogueBandShown, catalogueHeaderLooksFills, catalogueStage, type CatalogueStageInputs } from './catalogueStage';

const base: CatalogueStageInputs = {
  photoCount: 14, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null, cullWaiting: null,
  withLook: 0, delivery: null, canChooseLook: true,
};
const live: ProjectWaiting = { label: 'Preparing 3 of 11…', destination: { kind: 'review', jobId: 'run', section: 'progress' } };
const ready: ProjectWaiting = { label: '8 ready to keep', destination: { kind: 'review', jobId: 'run', section: 'ready' } };
const fresh: ProjectWaiting = { label: '3 photos waiting to try “White”',
  destination: { kind: 'new-photos', methodId: 'look', photoIds: ['a', 'b', 'c'], signature: 's', arrivals: false } };

describe('catalogueHeaderLooksFills: the header fills Looks… only while the band offers no step', () => {
  // [name, inputs, the band's own button kind, whether the band's button is filled, whether Looks… is]
  const cases: [string, Partial<CatalogueStageInputs>, string | undefined, boolean, boolean][] = [
    ['no photos', { photoCount: 0 }, undefined, false, true],
    ['photos and nothing to say yet', { canChooseLook: false }, undefined, false, true],
    ['a run in progress (Stop)', { waiting: live, run: { ready: 2, held: 0, stopping: false, done: 3, total: 11 } }, 'stop', false, false],
    ['photos waiting to try a look (Apply)', { waiting: fresh }, 'waiting', false, false],
    ['drafts on the grid with no button on the band', { waiting: ready }, undefined, false, true],
    ['photos and no look yet (Looks… on the band)', {}, 'open-looks', true, false],
    ['the suggestion put away (Suggest a Look)', { proposal: 'dismissed' }, 'show-proposal', false, false],
    ['importing (Stop)', { importing: { label: 'Adding 3 of 14…', stopping: false, stopTitle: 't' } }, 'stop-import', false, false],
    ['exporting (Stop)', { exportRun: { pending: true, stopping: false, label: 'x', problem: false } }, 'stop-export', false, false],
    ['keep ready', { waiting: { ...ready, readyCount: 8 } }, 'keep-ready', true, false],
    ['settled, export', { withLook: 14 }, 'export', true, false],
  ];
  it.each(cases)('%s', (_name, inputs, kind, bandFills, looksFills) => {
    const stage = catalogueStage({ ...base, ...inputs });
    expect(stage.primary?.kind).toBe(kind);
    expect(catalogueBandFillsPrimary(stage)).toBe(bandFills);
    expect(catalogueHeaderLooksFills(stage)).toBe(looksFills);
    // Never two filled buttons, and Looks… never fills beside a band button of any kind.
    expect(catalogueBandFillsPrimary(stage) && catalogueHeaderLooksFills(stage)).toBe(false);
    if (catalogueBandShown(stage) && stage.primary) expect(catalogueHeaderLooksFills(stage)).toBe(false);
  });
});
