import { afterEach, describe, expect, it, vi } from 'vitest';

import * as jobsDatabase from '@/lib/automation/project/jobs/database';
import { materializeProjectMethodCandidate } from '@/lib/automation/project/jobs/projectMethodCandidate';
import { keepProjectMethodResults } from '@/lib/automation/project/jobs/projectMethodKeep';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import type { AutomationJobPlan } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodCandidateRecord } from '@/lib/automation/project/jobs/projectMethodTypes';
import { DEFAULT_BATCH_EXPORT_SETTINGS } from '@/lib/library/batchExportSettings';

import { exportsKeptPicturesExactly, openKeptMethodPictures } from './keptMethodPictures';

vi.mock('@/lib/automation/project/jobs/projectMethodBatchPool', async importOriginal => ({
  ...await importOriginal<object>(),
  // Draws here instead of in a worker, and like the real pool refuses a drawing while every worker is busy.
  ProjectMethodBatchPool: class {
    private busy = 0;
    constructor(private readonly width: number) {}
    async materialize(plan: AutomationJobPlan, record: ProjectMethodCandidateRecord) {
      if (this.busy >= this.width) throw new Error('The local method worker pool is at capacity.');
      this.busy += 1;
      try { return await materializeProjectMethodCandidate(plan, record); } finally { this.busy -= 1; }
    }
    dispose() {}
  },
}));

afterEach(() => { vi.restoreAllMocks(); });

const yes = () => true;
const DRAFTS = { targetEdge: 720, sourceScale: 13 };

describe('openKeptMethodPictures', () => {
  it('draws the picture of a kept photo again, and only while Keep’s version is the saved one', async () => {
    const { project, database, coordinator, publication, submission } = await methodJobTestSetup(undefined, false, [], DRAFTS);
    await coordinator.runNext();
    expect(await keepProjectMethodResults('method-job', [0], { database, ...publication })).toEqual(['kept']);
    vi.spyOn(jobsDatabase.automationJobsDatabase, 'list').mockImplementation(() => database.list());
    vi.spyOn(jobsDatabase.automationJobsDatabase, 'listItems').mockImplementation(id => database.listItems(id));
    vi.spyOn(jobsDatabase.automationJobsDatabase, 'readMethodCandidate').mockImplementation((id, ordinal) => database.readMethodCandidate(id, ordinal));
    const [kept, unkept] = project.documents;
    // The stored draft is a smaller picture; Keep and the export both draw it at full size.
    const draft = (await database.readMethodCandidate('method-job', 0))!;
    expect(draft.candidate.deferredRaster).toBeDefined();
    const full = await materializeProjectMethodCandidate(submission.plan, draft);
    if (full.kind !== 'full') throw new Error('expected the full-size result');
    const drawn = full.record.candidate.preview;

    const pictures = openKeptMethodPictures(project, project.documents);
    // The export prepares several photos at once.
    const picture = { width: drawn.width, height: drawn.height, data: drawn.rgba };
    expect(await Promise.all([pictures.read(kept!, yes), pictures.read(kept!, yes)])).toEqual([picture, picture]);
    expect(await pictures.read(unkept!, yes)).toBeNull();
    expect(await pictures.read(kept!, () => false)).toBeNull();
    expect([...pictures.undrawn]).toEqual([]);
    // The run's drawing is gone, or draws to something else than Keep checked: the person has to hear of it.
    for (const broken of [null, { ...draft, candidate: { ...draft.candidate, deferredRaster: undefined }, payloadDigest: 'another' }]) {
      vi.mocked(jobsDatabase.automationJobsDatabase.readMethodCandidate).mockResolvedValueOnce(broken as typeof draft | null);
      expect(await pictures.read(kept!, yes)).toBeNull();
      expect([...pictures.undrawn]).toEqual([kept!.id]);
      expect(await pictures.read(kept!, yes)).toEqual(picture);
      expect([...pictures.undrawn]).toEqual([]);
    }
    pictures.dispose();
    expect(await pictures.read(kept!, yes)).toBeNull();

    // A save after Keep gives the photo another head, and its own saved picture goes out.
    kept!.source = { kind: 'snapshot', tileDocumentId: 'saved-after-keep', fidelity: 'editable' };
    expect(await openKeptMethodPictures(project, project.documents).read(kept!, yes)).toBeNull();
  });

  it('is used for a PNG at the photo’s own size only', () => {
    const png = { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png' as const, longEdgePreset: 'full' as const };
    expect(exportsKeptPicturesExactly(png)).toBe(true);
    expect(exportsKeptPicturesExactly({ ...png, format: 'jpeg' })).toBe(false);
    expect(exportsKeptPicturesExactly({ ...png, sourceChoice: 'originals' })).toBe(false);
    expect(exportsKeptPicturesExactly({ ...png, canvas: { width: 1000, height: 1000 } })).toBe(false);
  });
});
