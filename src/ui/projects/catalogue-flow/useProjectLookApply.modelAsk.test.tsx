// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { OBJECT_MODEL_ALLOWED_KEY } from '@/lib/segmentation/objectModelChoice';
import { askAgainFromRun, endObjectModelVisit, objectModelApplyAgain, objectModelNotNow, ranWithoutObjectModel, setObjectModelNotNow } from '@/ui/projects/away/objectModelNotNow';
import { PROJECT_METHODS_COPY } from '@/ui/projects/project-methods-lazy/projectMethodsCopy';
import { useProjectLookApply, type ProjectLookRunTarget } from './useProjectLookApply';

// A run of a look that needs the on-device object model never starts the 176 MB download itself: until the model is
// here or the person answered, Apply starts nothing and tells its host to draw the question with its Download button.

const mocks = vi.hoisted(() => ({ needs: true, ready: false, starts: 0, submits: 0, deleted: [] as boolean[], plain: vi.fn(async () => false) }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({
  submitProjectMethod: async () => { mocks.submits += 1; return { status: 'created', job: { id: 'job' } }; } }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodSavedLooks', async (original) => ({
  ...(await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodSavedLooks')>()),
  savedLookDeleted: async () => mocks.deleted.shift() ?? false,
}));
vi.mock('@/lib/automation/project/jobs/projectMethodPlan', async (original) => ({
  ...(await original<typeof import('@/lib/automation/project/jobs/projectMethodPlan')>()),
  requireCurrentProjectLook: async () => undefined,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async (original) => ({
  ...(await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>()),
  projectMethodRunSubmission: async () => ({ submission: {}, unreadable: [] }),
  startProjectMethodRun: async (_id: string, _total: number, submit: (progress: () => void, signal: AbortSignal) => Promise<object>) => {
    mocks.starts += 1;
    return { state: 'submitted', ...await submit(() => undefined, new AbortController().signal) };
  },
}));
vi.mock('@/ui/projects/useRememberedChoices', () => ({ bindPersonStartedRun: async () => undefined }));
vi.mock('@/ui/projects/away/objectModelAsk', async (original) => ({
  ...(await original<typeof import('@/ui/projects/away/objectModelAsk')>()),
  lookNeedsObjectModel: async () => mocks.needs,
  objectModelReady: async () => mocks.ready,
}));
vi.mock('@/ui/projects/away/plainPhotoCheck', () => ({ lookRunsWithoutObjectModel: mocks.plain }));

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as unknown as LibraryProject;
const SCOPE = { fixedScope: false, applyingUncoveredPhotos: false };
const target = { version: { definition: {}, provenance: { model: 'x' } }, proof: {} } as unknown as ProjectLookRunTarget;

afterEach(() => { mocks.needs = true; mocks.ready = false; mocks.starts = 0; mocks.submits = 0; mocks.deleted = []; mocks.plain.mockReset(); mocks.plain.mockResolvedValue(false); endObjectModelVisit('p'); });

describe('useProjectLookApply: the model question before a run', () => {
  it('starts nothing and asks when the look needs the model and it is not ready', async () => {
    const setMessage = vi.fn();
    const { result } = renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage }));
    act(() => result.current.setRunTarget(target));
    expect(result.current.asksForModel).toBe(false);
    await act(async () => { expect(await result.current.applyLook(target, ['a'], SCOPE)).toBeNull(); });
    expect(mocks.starts).toBe(0);
    expect(result.current.asksForModel).toBe(true);
    // The sentence is the question's own, beside its button: never a message with nothing to press.
    expect(setMessage.mock.calls.every(([message]) => message === null)).toBe(true);
    // Another look, or Not Now, drops the question.
    act(() => result.current.setRunTarget({ ...target }));
    expect(result.current.asksForModel).toBe(false);
    act(() => result.current.setRunTarget(target));
    act(() => result.current.dismissModelAsk());
    expect(result.current.asksForModel).toBe(false);
  });

  it('starts as before when the model is ready, or the look does not need it', async () => {
    const setMessage = vi.fn();
    const { result } = renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage }));
    mocks.ready = true;
    await result.current.applyLook(target, ['a'], SCOPE);
    mocks.ready = false; mocks.needs = false;
    await result.current.applyLook(target, ['a'], SCOPE);
    expect(mocks.starts).toBe(2);
  });

  it('starts without a question when no photo of the run can need the model, and says so to nobody', async () => {
    mocks.plain.mockResolvedValue(true);
    const { result } = renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage: vi.fn() }));
    act(() => result.current.setRunTarget(target));
    await act(async () => { await result.current.applyLook(target, ['a', 'b'], SCOPE); });
    expect(mocks.plain).toHaveBeenCalledExactlyOnceWith(project, target.version, ['a', 'b']);
    expect(mocks.starts).toBe(1);
    expect(result.current.asksForModel).toBe(false);
    // Nothing was allowed or refused on the person's behalf; the run is noted, so a photo held for the model still asks.
    expect(localStorage.getItem(OBJECT_MODEL_ALLOWED_KEY)).toBeNull();
    expect(objectModelNotNow('p')).toBe(false);
    expect(ranWithoutObjectModel('p', 'job')).toBe(true);
  });

  it.each<[string, Partial<ProjectLookRunTarget>, () => Promise<boolean>]>([
    ['the photos were learned with logos', { markLearningDocumentIds: ['a'] }, async () => true],
    ['the look was proved on learned logos', { provedWithLearnedMarks: true }, async () => true],
    ['the check fails', {}, async () => { throw new Error('worker'); }],
  ])('still asks when %s', async (_when, change, plain) => {
    mocks.plain.mockImplementation(plain);
    const { result } = renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage: vi.fn() }));
    const marked = { ...target, ...change } as unknown as ProjectLookRunTarget;
    act(() => result.current.setRunTarget(marked));
    await act(async () => { await result.current.applyLook(marked, ['a'], SCOPE).catch(() => undefined); });
    expect(mocks.starts).toBe(0);
    expect(result.current.asksForModel).toBe(true);
  });

  const mount = () => renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage: vi.fn() }));
  const apply = (hook: ReturnType<typeof mount>) => act(async () => { await hook.result.current.applyLook(target, ['a'], SCOPE); });

  it('after Not Now runs without asking again, and marks the run as one without the model', async () => {
    const hook = mount();
    act(() => hook.result.current.setRunTarget(target));
    await apply(hook);
    expect(hook.result.current.appliesWithoutModel).toBe(false);
    act(() => hook.result.current.applyWithoutModel());
    expect(hook.result.current).toMatchObject({ asksForModel: false, appliesWithoutModel: true });
    expect(mocks.starts).toBe(0);
    await apply(hook);
    expect(mocks.starts).toBe(1);
    expect(hook.result.current.asksForModel).toBe(false);
    expect(ranWithoutObjectModel('p', 'job')).toBe(true);
    // The Looks dialog closed and opened again on the same page: still no question.
    hook.unmount();
    const again = mount();
    act(() => again.result.current.setRunTarget(target));
    await apply(again);
    expect(mocks.starts).toBe(2);
    expect(again.result.current.asksForModel).toBe(false);
  });

  it('an Apply that starts takes "Apply the look again" away; one that only asks does not', async () => {
    const hook = mount();
    act(() => askAgainFromRun('p'));
    await apply(hook);
    expect(mocks.starts).toBe(0);
    expect(objectModelApplyAgain('p')).toBe(true);
    mocks.ready = true;
    await apply(hook);
    expect(mocks.starts).toBe(1);
    expect(objectModelApplyAgain('p')).toBe(false);
  });

  it.each([['Download… is pressed', () => setObjectModelNotNow('p', false)], ['the person leaves the project page', () => endObjectModelVisit('p')]])(
    'asks again once %s', async (_when, forget) => {
      const hook = mount();
      act(() => hook.result.current.setRunTarget(target));
      await apply(hook);
      act(() => hook.result.current.applyWithoutModel());
      act(forget);
      expect(hook.result.current.appliesWithoutModel).toBe(false);
      await apply(hook);
      expect(mocks.starts).toBe(0);
      expect(hook.result.current.asksForModel).toBe(true);
    });

  it('stops saying that Apply works without the download once another tab says yes', async () => {
    const hook = mount();
    act(() => hook.result.current.setRunTarget(target));
    await apply(hook);
    act(() => hook.result.current.applyWithoutModel());
    expect(hook.result.current.appliesWithoutModel).toBe(true);
    localStorage.setItem(OBJECT_MODEL_ALLOWED_KEY, '1');
    act(() => { window.dispatchEvent(new StorageEvent('storage', { key: OBJECT_MODEL_ALLOWED_KEY })); });
    expect(hook.result.current.appliesWithoutModel).toBe(false);
    localStorage.removeItem(OBJECT_MODEL_ALLOWED_KEY);
  });

  it('a Not Now on one project is not one on another, and a run with the model is not marked', async () => {
    setObjectModelNotNow('other', true);
    const hook = mount();
    act(() => hook.result.current.setRunTarget(target));
    await apply(hook);
    expect(mocks.starts).toBe(0);
    endObjectModelVisit('other');
    setObjectModelNotNow('p', true);
    mocks.ready = true;
    await apply(hook);
    expect(mocks.starts).toBe(1);
    expect(ranWithoutObjectModel('p', 'job')).toBe(false);
  });
});

describe('useProjectLookApply: a look deleted in another tab', () => {
  it('starts nothing and says so', async () => {
    mocks.needs = false; mocks.deleted = [true];
    const setMessage = vi.fn();
    const { result } = renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage }));
    expect(await result.current.applyLook(target, ['a'], SCOPE)).toBeNull();
    expect(setMessage).toHaveBeenLastCalledWith(PROJECT_METHODS_COPY.lookDeleted);
    expect(mocks.starts).toBe(0);
  });

  it('submits no run when the look goes while the photos are read', async () => {
    mocks.needs = false; mocks.deleted = [false, true];
    const { result } = renderHook(() => useProjectLookApply({ project, live: { current: true }, setMessage: vi.fn() }));
    await expect(result.current.applyLook(target, ['a'], SCOPE)).rejects.toThrow(PROJECT_METHODS_COPY.lookDeleted);
    expect(mocks.submits).toBe(0);
  });
});
