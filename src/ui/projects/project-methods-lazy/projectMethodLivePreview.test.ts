import { afterEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { HAND_BUILT_DEFAULTS } from './projectMethodHandBuilt';

const flow = vi.hoisted(() => ({
  tryProjectMethodOnSamples: vi.fn(),
  acceptProjectSample: vi.fn(),
  proveProjectMethod: vi.fn(),
  saveProvenProjectMethod: vi.fn(),
  startProjectMethodRun: vi.fn(),
  projectMethodRunSubmission: vi.fn(),
}));
vi.mock('./projectMethodFlow', () => flow);

afterEach(() => vi.clearAllMocks());

const project = { id: 'p', documents: [] } as unknown as LibraryProject;

it('renders one sample with an unsaved Look and never accepts, proves, saves or starts a run', async () => {
  const { createProjectMethodLivePreview } = await import('./projectMethodLivePreview');
  const trial = { refId: 'a', witness: null, trial: null, reason: null };
  flow.tryProjectMethodOnSamples.mockImplementation(async (_p, _v, _params, ids: string[], reader: (p: LibraryProject, id: string) => Promise<unknown>) => {
    await reader(project, ids[0]!);
    return [trial];
  });
  const readSource = vi.fn(async () => ({}) as never);
  const subject = vi.fn();
  const preview = createProjectMethodLivePreview(project, readSource, subject, null);
  const signal = new AbortController().signal;
  expect(await preview({ ...HAND_BUILT_DEFAULTS, name: '', request: '' }, 'a', signal)).toBe(trial);
  expect(await preview({ ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.2 }, 'a', signal)).toBe(trial);
  const [, version, , ids, , onProgress, passedSignal, passedSubject, markSet] = flow.tryProjectMethodOnSamples.mock.calls[1]!;
  expect(version.provenance.model).toBe('on-device');
  expect(ids).toEqual(['a']);
  expect([onProgress, passedSignal, passedSubject, markSet]).toEqual([undefined, signal, subject, null]);
  // The decoded photo is reused while the same sample stays active.
  expect(readSource).toHaveBeenCalledTimes(1);
  expect(flow.acceptProjectSample).not.toHaveBeenCalled();
  expect(flow.proveProjectMethod).not.toHaveBeenCalled();
  expect(flow.saveProvenProjectMethod).not.toHaveBeenCalled();
  expect(flow.startProjectMethodRun).not.toHaveBeenCalled();
  expect(flow.projectMethodRunSubmission).not.toHaveBeenCalled();
});

it('returns nothing for an aborted render', async () => {
  const { createProjectMethodLivePreview } = await import('./projectMethodLivePreview');
  const controller = new AbortController();
  flow.tryProjectMethodOnSamples.mockImplementation(async () => { controller.abort(); return [{ refId: 'a', witness: null, trial: null, reason: null }]; });
  const preview = createProjectMethodLivePreview(project, vi.fn(), undefined, null);
  expect(await preview({ ...HAND_BUILT_DEFAULTS, name: '', request: '' }, 'a', controller.signal)).toBeNull();
});
