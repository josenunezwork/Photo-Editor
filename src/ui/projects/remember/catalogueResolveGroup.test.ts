import { describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodJobTestSetup } from '@/lib/automation/project/jobs/projectMethodTestFixtures';
import type { LibraryProject } from '@/lib/library/types';
import { projectMethodResultRows, type ProjectMethodResultRow } from '@/ui/projects/project-methods-lazy/projectMethodFlow';
import { resolveNeedCheckGroupInReview } from '@/ui/projects/project-methods-lazy/projectMethodReviewResolve';
import { pageChoiceOrdinals, resolveAndRecordChoice, resolveGroupOnPage, type PageResolvePorts } from './catalogueResolveGroup';

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as LibraryProject;
const row = (ordinal: number, extra: Partial<ProjectMethodResultRow> = {}): ProjectMethodResultRow =>
  ({ ordinal, documentRefId: `d${ordinal}`, state: 'needs-check', reason: null, ...extra });
const tooSmall = (extra: { keepSizeEligible?: boolean } = {}) =>
  ({ failures: ['source-enlargement-required'], sourceSize: { width: 10, height: 10 }, ...extra });
const look = { schema: 'general-image-method-v6', artifact: { targetProfile: { width: 32, height: 32 } } } as never;

type Item = { ordinal: number; status: string; methodResult?: unknown };
function fakePorts(before: Item[], after: Item[], resolve: PageResolvePorts['resolve'] = vi.fn(async () => ({ promoted: 0, stillNeedsCheck: 0, total: 0 }))) {
  let calls = 0;
  const database = { marker: 'db' } as unknown as PageResolvePorts['database'];
  const readSource = vi.fn() as unknown as PageResolvePorts['readSource'];
  return {
    resolve, database, readSource,
    listItems: vi.fn(async () => ({ items: calls++ === 0 ? before : after })),
    refresh: vi.fn(async () => undefined),
  } satisfies PageResolvePorts;
}

describe('pageChoiceOrdinals', () => {
  it('takes only held rows whose one reason is Too small, and keep-size only where the row says it fits', () => {
    const rows = [
      row(0, { failure: tooSmall({ keepSizeEligible: true }) }),
      row(1, { failure: { ...tooSmall({ keepSizeEligible: true }), failures: ['source-enlargement-required', 'margin-text'] } }),
      row(2, { failure: { failures: ['margin-text'] } }),
      row(3, { failure: tooSmall({ keepSizeEligible: false }) }),
      row(4, { failure: tooSmall() }),
    ];
    expect(pageChoiceOrdinals(rows, 'keep-size', look)).toEqual([0]);
    expect(pageChoiceOrdinals(rows, 'smaller-result', look)).toEqual([0, 3, 4]);
    // Without the look Smaller Result cannot be decided, so it is not offered.
    expect(pageChoiceOrdinals(rows, 'smaller-result')).toEqual([]);
  });

  it('Bar A: a photo whose result is already kept or made is never in the list', () => {
    for (const state of ['kept', 'changed', 'pending', 'undone'] as const) {
      const rows = [row(0, { state, failure: tooSmall({ keepSizeEligible: true }) })];
      expect(pageChoiceOrdinals(rows, 'keep-size', look)).toEqual([]);
      expect(pageChoiceOrdinals(rows, 'smaller-result', look)).toEqual([]);
    }
  });
});

describe('resolveGroupOnPage', () => {
  it('hands the choice, ordinals, database and run to the entry unchanged and lists only new results as promoted', async () => {
    const resolve = vi.fn(async () => ({ promoted: 1, stillNeedsCheck: 1, total: 2 }));
    const ports = fakePorts(
      [{ ordinal: 3, status: 'succeeded', methodResult: {} }, { ordinal: 4, status: 'skipped' }, { ordinal: 5, status: 'skipped' }],
      [{ ordinal: 3, status: 'succeeded', methodResult: {} }, { ordinal: 4, status: 'succeeded', methodResult: {} }, { ordinal: 5, status: 'skipped' },
        { ordinal: 9, status: 'succeeded', methodResult: {} }],
      resolve,
    );
    const ordinals = [3, 4, 5];
    const outcome = await resolveGroupOnPage({ project, jobId: 'job-1', choice: 'keep-size', ordinals }, ports);
    expect(resolve).toHaveBeenCalledOnce();
    const arg = (resolve.mock.calls[0] as unknown[])[0] as Record<string, unknown>;
    expect(arg.override).toBe('keep-size');
    expect(arg.ordinals).toBe(ordinals);
    expect(arg.database).toBe(ports.database);
    expect(arg.readSource).toBe(ports.readSource);
    expect(arg.jobId).toBe('job-1');
    expect(arg.project).toBe(project);
    expect(outcome).toEqual({ requested: 3, promoted: [4], stillNeedYou: 2 });
    expect(ports.refresh).toHaveBeenCalledOnce();
  });

  it('never throws: a failing entry leaves every photo needing the person and still refreshes', async () => {
    const ports = fakePorts([], [], vi.fn(async () => { throw new Error('gone'); }));
    expect(await resolveGroupOnPage({ project, jobId: 'job-1', choice: 'smaller-result', ordinals: [1, 2] }, ports))
      .toEqual({ requested: 2, promoted: [], stillNeedYou: 2 });
    expect(ports.refresh).toHaveBeenCalledOnce();
  });
});

it('resolveGroupOnPage gives the entry the evidence its caller watches', async () => {
  const resolve = vi.fn(async (_input: { subjectEvidence?: unknown }) => ({ promoted: 0, stillNeedsCheck: 1, total: 1 }));
  const evidence = vi.fn() as unknown as NonNullable<PageResolvePorts['subjectEvidence']>, watched = vi.fn() as unknown as typeof evidence;
  const ports: PageResolvePorts = { ...fakePorts([], [], resolve as unknown as PageResolvePorts['resolve']), subjectEvidence: evidence };
  const watchSubject = vi.fn(() => watched);
  await resolveGroupOnPage({ project, jobId: 'job-1', choice: 'keep-size', ordinals: [1], watchSubject }, ports);
  expect(watchSubject).toHaveBeenCalledWith(evidence);
  expect(resolve.mock.calls[0]![0].subjectEvidence).toBe(watched);
});

describe('resolveGroupOnPage when the entry stops part way', () => {
  for (const error of [new Error('gone'), new DOMException('Aborted', 'AbortError')]) {
    it(`counts the drafts made before a ${error.name} as made`, async () => {
      const ports = fakePorts(
        [{ ordinal: 1, status: 'skipped' }, { ordinal: 2, status: 'skipped' }],
        [{ ordinal: 1, status: 'succeeded', methodResult: {} }, { ordinal: 2, status: 'skipped' }],
        vi.fn(async () => { throw error; }),
      );
      expect(await resolveGroupOnPage({ project, jobId: 'job-1', choice: 'keep-size', ordinals: [1, 2] }, ports))
        .toEqual({ requested: 2, promoted: [1], stillNeedYou: 1 });
      expect(ports.refresh).toHaveBeenCalledOnce();
    });
  }
});

async function smallSource(identity: string, productHeight: number, w = 32, h = 32): Promise<LocalMethodSource> {
  // The made look targets 32x32 with a 0.1 margin: an 18 px product fills 70% of its band (keep-size eligible),
  // a 10 px product 39% (not eligible).
  const rgba = new Uint8Array(w * h * 4);
  const pw = Math.max(8, Math.round(productHeight * 0.75));
  const x0 = Math.floor((w - pw) / 2), y0 = Math.floor((h - productHeight) / 2);
  for (let y = y0; y < y0 + productHeight; y++) for (let x = x0; x < x0 + pw; x++) rgba.set([72, 84, 98, 255], (y * w + x) * 4);
  const digest = await sha256Bytes(rgba);
  return { width: w, height: h, rgba, identity, revision: '1', decoder: 'test-srgb', orientation: 1, profile: 'srgb',
    originalByteDigest: digest, originalByteLength: rgba.byteLength };
}

describe('resolveAndRecordChoice', () => {
  it('records the choice, as the person\'s, only for photos this press gave a draft', async () => {
    const ports = fakePorts(
      [{ ordinal: 3, status: 'succeeded', methodResult: {} }, { ordinal: 4, status: 'skipped' }, { ordinal: 5, status: 'skipped' }],
      [{ ordinal: 3, status: 'succeeded', methodResult: {} }, { ordinal: 4, status: 'succeeded', methodResult: {} }, { ordinal: 5, status: 'skipped' }],
    );
    const record = vi.fn(async () => 1);
    const outcome = await resolveAndRecordChoice({ project, jobId: 'job-1', choice: 'smaller-result', ordinals: [3, 4, 5],
      rows: [row(3), row(4), row(5)] }, ports, record);
    expect(outcome).toEqual({ requested: 3, promoted: [4], stillNeedYou: 2 });
    expect(record).toHaveBeenCalledOnce();
    expect(record).toHaveBeenCalledWith(project, 'job-1',
      [{ ordinal: 4, refId: 'd4', reason: 'source-enlargement-required', outcome: 'smaller-result' }]);
  });

  it('writes nothing when no draft was made, and a failed write does not reach the caller', async () => {
    const none = vi.fn(async () => 0);
    await resolveAndRecordChoice({ project, jobId: 'job-1', choice: 'keep-size', ordinals: [1], rows: [row(1)] },
      fakePorts([], [], vi.fn(async () => { throw new Error('gone'); })), none);
    expect(none).not.toHaveBeenCalled();
    const failing = vi.fn(async () => { throw new Error('refused'); });
    await expect(resolveAndRecordChoice({ project, jobId: 'job-1', choice: 'keep-size', ordinals: [1], rows: [row(1)] },
      fakePorts([], [{ ordinal: 1, status: 'succeeded', methodResult: {} }]), failing)).resolves.toMatchObject({ promoted: [1] });
    expect(failing).toHaveBeenCalledOnce();
  });
});

describe('Review closed', () => {
  it('stages a keep-size draft through Review\'s own entry with no Review mounted', async () => {
    const s = await methodJobTestSetup(undefined, false, [await smallSource('small-eligible', 18), await smallSource('small-tiny', 10)]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const rows = await projectMethodResultRows(s.database, 'method-job');
    const eligible = rows.find(r => r.documentRefId === 'small-eligible')!.ordinal;
    const ordinals = pageChoiceOrdinals(rows, 'keep-size', s.version.definition);
    expect(ordinals).toEqual([eligible]);
    const before = structuredClone(s.project);
    const refresh = vi.fn(async () => undefined);
    const outcome = await resolveGroupOnPage({ project: s.project, jobId: 'method-job', choice: 'keep-size', ordinals }, {
      resolve: resolveNeedCheckGroupInReview, database: s.database, readSource: s.publication.readSource,
      listItems: jobId => s.database.listItems(jobId), refresh,
    });
    expect(outcome).toEqual({ requested: 1, promoted: [eligible], stillNeedYou: 0 });
    expect((await s.database.readMethodCandidate('method-job', eligible))?.reviewOverride).toBe('keep-size');
    // Nothing is kept: the project and its History are untouched.
    expect(s.project).toEqual(before);
    expect(s.commands()).toBe(0);
    expect(refresh).toHaveBeenCalledOnce();
  });

  it('says why Smaller Result left a photo: its product is too small for the smaller frame too', async () => {
    // Offered from the photo's size alone (24 x 22 under a 32 x 32 look); only the run knows the product's own size.
    const s = await methodJobTestSetup(undefined, false, [await smallSource('tiny-product', 10, 24, 22)]);
    expect(await s.coordinator.runNext()).toMatchObject({ status: 'ran' });
    const rows = await projectMethodResultRows(s.database, 'method-job');
    const ordinals = pageChoiceOrdinals(rows, 'smaller-result', s.version.definition);
    const press = (readSource: PageResolvePorts['readSource'], of: LibraryProject) => resolveGroupOnPage(
      { project: of, jobId: 'method-job', choice: 'smaller-result', ordinals },
      { resolve: resolveNeedCheckGroupInReview, database: s.database, readSource, listItems: id => s.database.listItems(id), refresh: async () => undefined },
    );
    expect(ordinals).toHaveLength(1);
    const left = { requested: 1, promoted: [], stillNeedYou: 1 };
    expect(await press(s.publication.readSource, s.project)).toEqual({ ...left, why: [['source-enlargement-required']] });
    expect(await press(async () => { throw new Error('gone'); }, s.project)).toEqual({ ...left, why: ['photo-unreadable'] });
    expect(await press(s.publication.readSource, { ...s.project, documents: [] })).toEqual({ ...left, why: ['photo-changed'] });
  });
});
