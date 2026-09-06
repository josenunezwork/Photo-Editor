import { beforeEach, expect, it, vi } from 'vitest';
import type { ProjectSeriesPreparedViewV1 } from '@/lib/automation/agent/project/projectSeriesAdaptation';
import { prepareProjectSeriesContinuationV1, type ProjectSeriesContinuationInputV1 } from './projectSeriesContinuation';
const mocks = vi.hoisted(() => ({ prepare: vi.fn(), submit: vi.fn(), disposeRender: vi.fn(), disposeSubmit: vi.fn(), createRender: vi.fn(), createSubmit: vi.fn() }));
vi.mock('@/lib/automation/agent/project/projectSeriesAdaptation', () => ({ prepareProjectSeriesV1: mocks.prepare }));
vi.mock('./creativeSeriesRenderHost', () => ({ createCreativeSeriesRenderHostV1: mocks.createRender, createCreativeSeriesSubmissionHostV1: mocks.createSubmit }));
function fixture() {
  const intent = { version: 'creative-series-intent-v1' as const, id: 'new-intent', projectId: 'project', revision: 1, canaryRefId: 'anchor', groups: [{ id: 'group', anchorRefId: 'anchor', targetRefIds: ['anchor', 'remaining'] }], excludedRefIds: [], preserveMoodRefIds: [], neutralPatches: [] };
  const input: ProjectSeriesContinuationInputV1 = { sourceJobId: 'old-job', preparation: { id: 'new-manifest', assignmentId: 'assignment', assignmentDigest: 'digest', projectUpdatedAt: 10, intent, heads: [] }, titles: new Map(), isCurrent: vi.fn(async () => true) };
  const prepared: ProjectSeriesPreparedViewV1 = { manifest: { version: 'creative-series-manifest-v1', id: 'new-manifest', assignmentId: 'assignment', assignmentDigest: 'digest', projectId: 'project', projectUpdatedAt: 10, intentDigest: 'intent-digest', canaryRefId: 'anchor', targets: [] }, manifestDigest: 'new-digest', artifacts: new Map(), previewUrls: new Map(), release: vi.fn() };
  mocks.prepare.mockResolvedValue(prepared);
  return { input, prepared };
}
beforeEach(() => {
  vi.clearAllMocks(); mocks.createRender.mockReturnValue({ port: { dispose: mocks.disposeRender }, registry: {} });
  mocks.createSubmit.mockReturnValue({ submit: mocks.submit, dispose: mocks.disposeSubmit }); mocks.submit.mockResolvedValue({ status: 'submitted', jobId: 'new-job' });
});
it('prepares without submitting, rechecks before explicit acceptance, and holds artifacts until Stop', async () => {
  const f = fixture(), controller = new AbortController();
  const session = await prepareProjectSeriesContinuationV1(f.input, controller.signal);
  expect(session).not.toBeNull(); expect(mocks.submit).not.toHaveBeenCalled();
  const acceptance = { manifestDigest: 'new-digest', selectedCount: 1, selectedTargetIds: ['remaining'] };
  expect(await session!.accept(acceptance, new AbortController().signal)).toBe('submitted');
  expect(mocks.submit.mock.calls[0][0]).toEqual({ intent: f.input.preparation.intent, manifest: f.prepared.manifest, acceptance, artifacts: f.prepared.artifacts });
  expect(mocks.createSubmit.mock.calls[0]).toHaveLength(1);
  expect(f.prepared.release).not.toHaveBeenCalled();
  controller.abort(); expect(f.prepared.release).toHaveBeenCalledOnce(); expect(mocks.disposeSubmit).toHaveBeenCalledOnce();
});
it('refuses changed saved scope both before rendering and again before acceptance', async () => {
  const f = fixture(); let current = false;
  const input = { ...f.input, isCurrent: async () => current };
  expect(await prepareProjectSeriesContinuationV1(input, new AbortController().signal)).toBeNull(); expect(mocks.prepare).not.toHaveBeenCalled();
  current = true; const session = await prepareProjectSeriesContinuationV1(input, new AbortController().signal);
  current = false;
  expect(await session!.accept({ manifestDigest: 'new-digest', selectedCount: 1, selectedTargetIds: ['remaining'] }, new AbortController().signal)).toBe('refused');
  expect(mocks.submit).not.toHaveBeenCalled(); session!.release();
});
it('releases a late preparation after cancellation and never returns it for review', async () => {
  const f = fixture(), controller = new AbortController();
  let resolve!: (value: ProjectSeriesPreparedViewV1) => void;
  mocks.prepare.mockReturnValue(new Promise<ProjectSeriesPreparedViewV1>((done) => { resolve = done; }));
  const pending = prepareProjectSeriesContinuationV1(f.input, controller.signal);
  await vi.waitFor(() => expect(mocks.prepare).toHaveBeenCalledOnce());
  controller.abort(); resolve(f.prepared);
  expect(await pending).toBeNull(); expect(f.prepared.release).toHaveBeenCalled(); expect(mocks.submit).not.toHaveBeenCalled();
});
