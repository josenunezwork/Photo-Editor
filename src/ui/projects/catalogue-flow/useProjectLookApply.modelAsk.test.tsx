// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { OBJECT_MODEL_ASK_COPY } from '@/ui/projects/away/objectModelAskCopy';
import { useProjectLookApply, type ProjectLookRunTarget } from './useProjectLookApply';

// A run of a look that needs the on-device object model never starts the 176 MB download itself: until the model is
// here or the person said yes, Apply asks in the page's message line and starts nothing.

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
    await expect(result.current.applyLook(target, ['a'], SCOPE)).resolves.toBeNull();
    expect(mocks.starts).toBe(0);
    expect(setMessage).toHaveBeenLastCalledWith(OBJECT_MODEL_ASK_COPY.ask(176));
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
