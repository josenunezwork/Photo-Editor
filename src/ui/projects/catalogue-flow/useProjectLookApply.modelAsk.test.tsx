// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { useProjectLookApply, type ProjectLookRunTarget } from './useProjectLookApply';

// A run of a look that needs the on-device object model never starts the 176 MB download itself: until the model is
// here or the person said yes, Apply starts nothing and tells its host to draw the question with its Download button.

const mocks = vi.hoisted(() => ({ needs: true, ready: false, starts: 0 }));
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({ useAutomationJobCoordinator: () => ({ submitProjectMethod: vi.fn() }) }));
vi.mock('@/lib/automation/project/jobs/projectMethodPlan', async (original) => ({
  ...(await original<typeof import('@/lib/automation/project/jobs/projectMethodPlan')>()),
  requireCurrentProjectLook: async () => undefined,
}));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async (original) => ({
  ...(await original<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>()),
  startProjectMethodRun: () => { mocks.starts += 1; return Promise.resolve({ status: 'started' }); },
}));
vi.mock('@/ui/projects/away/objectModelAsk', async (original) => ({
  ...(await original<typeof import('@/ui/projects/away/objectModelAsk')>()),
  lookNeedsObjectModel: async () => mocks.needs,
  objectModelReady: async () => mocks.ready,
}));

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: [] } as unknown as LibraryProject;
const SCOPE = { fixedScope: false, applyingUncoveredPhotos: false };
const target = { version: { definition: {}, provenance: { model: 'x' } }, proof: {} } as unknown as ProjectLookRunTarget;

afterEach(() => { mocks.needs = true; mocks.ready = false; mocks.starts = 0; });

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
});
