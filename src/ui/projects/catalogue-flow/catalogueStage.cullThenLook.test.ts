import { expect, it } from 'vitest';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { catalogueStage, type CatalogueStageInputs } from './catalogueStage';

const base: CatalogueStageInputs = {
  photoCount: 8, importing: null, importResult: null, exportRun: null, waiting: null, secondaryWaiting: null,
  cullWaiting: null, withLook: 0, delivery: null, canChooseLook: true,
};
const rejects: ProjectWaiting = { label: '2 rejects to review', destination: { kind: 'cull', flag: 'reject' } };
const ready: ProjectWaiting = { label: '8 ready to keep', destination: { kind: 'review', jobId: 'run', section: 'ready' } };

it('keeps a pending suggested look on show after a cull, with the rejects beside it', () => {
  const model = catalogueStage({ ...base, cullWaiting: rejects, proposal: 'showing' });
  expect(model.stage).toBe('no-look');
  // The suggested look speaks for itself: the band has no headline, only the rejects beside it.
  expect(model.headline).toBe('');
  expect(model.secondaryChecks).toBe(rejects);
});

it('keeps Show suggestion after Not Now and a cull, with the rejects beside it', () => {
  const model = catalogueStage({ ...base, cullWaiting: rejects, proposal: 'dismissed' });
  expect(model.stage).toBe('no-look');
  expect(model.primary?.kind).toBe('show-proposal');
  expect(model.secondaryChecks).toBe(rejects);
});

it('leaves the cull leading where no look is suggested or other work is on', () => {
  expect(catalogueStage({ ...base, cullWaiting: rejects }).stage).toBe('sorting');
  expect(catalogueStage({ ...base, cullWaiting: rejects, proposal: 'showing', canChooseLook: false }).stage).toBe('sorting');
  expect(catalogueStage({ ...base, cullWaiting: rejects, proposal: 'showing', withLook: 3 }).stage).toBe('sorting');
  expect(catalogueStage({ ...base, cullWaiting: rejects, proposal: 'showing', waiting: ready }).stage).toBe('ready');
});
