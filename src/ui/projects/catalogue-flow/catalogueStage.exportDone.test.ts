import { describe, expect, it } from 'vitest';
import { PROJECT_BATCH_EXPORT_COPY } from '@/ui/projects/projectBatchExportCopy';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

const base: CatalogueStageInputs = {
  photoCount: 6, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 5, delivery: null, canChooseLook: true,
};
const held: ProjectWaiting = { label: '1 held', destination: { kind: 'review', jobId: 'run', section: 'checks' } };
const result = PROJECT_BATCH_EXPORT_COPY.result(5, 0, 0);
const done = { pending: false, stopping: false, label: result, problem: false };
const delivery = { when: 'Just now', summary: 'ZIP sent to Downloads · 5 photos', changed: 0 };

describe('catalogueStage: a finished export shows in the band', () => {
  it('reads the export result while a held photo waits, and keeps Review as the action', () => {
    const model = catalogueStage({ ...base, exportRun: done, waiting: held, delivery });
    expect(model.headline).toBe(result);
    expect(model.secondary).toBe(held.label);
    expect(model.primary).toEqual({ kind: 'waiting', label: PROJECT_CARD_COPY.reviewWaiting, waiting: held });
    expect(model.details).toEqual(['full-review', 'export-run', 'delivery']);
  });

  it('with no waiting the band is as before', () => {
    const before = catalogueStage({ ...base, exportRun: null, delivery });
    expect(catalogueStage({ ...base, exportRun: done, delivery })).toEqual({ ...before, details: ['export-run', 'delivery'] });
    expect(before.stage).toBe('delivered');
  });

  it('a problem export keeps today’s path', () => {
    const problem = { ...done, label: 'x', problem: true };
    expect(catalogueStage({ ...base, exportRun: problem, waiting: held })).toMatchObject({ stage: 'checking', headline: held.label });
    expect(catalogueStage({ ...base, exportRun: problem }).stage).toBe('export-problem');
  });

  it('a pending export keeps Stop Export', () => {
    expect(catalogueStage({ ...base, exportRun: { ...done, pending: true, label: 'saving' }, waiting: held })).toMatchObject({
      stage: 'exporting', headline: 'saving', primary: { kind: 'stop-export' } });
  });
});
