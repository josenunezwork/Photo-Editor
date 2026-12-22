// @vitest-environment jsdom
import { act, cleanup, render, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { ProjectGridLookState } from './ProjectGridTile';
import { loadHoldsWithAsides, setHold } from './projectMethodReviewHolds';
import { EMPTY_PROJECT_PHOTO_QUERY, filterProjectPhotos } from './projectPhotoQueryModel';
import { projectPhotoActiveFilters } from './projectPhotoActiveFilters';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { useProjectPhotoHoldReason, useProjectPhotoLookSnapshot } from './useProjectPhotoLookStates';

vi.mock('@/lib/automation/generalImage/methodLocalCompatibility', () => ({ installedLocalMethodCatalog: async () => null }));
vi.mock('@/lib/automation/generalImage/methodProtocol', () => ({ parseStoredGeneralImageMethodVersion: () => null }));
vi.mock('./projectMethodReviewHolds', async importOriginal => {
  const actual = await importOriginal<typeof import('./projectMethodReviewHolds')>();
  return { ...actual, loadHoldsWithAsides: vi.fn(actual.loadHoldsWithAsides) };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.mocked(loadHoldsWithAsides).mockClear();
  window.localStorage.clear();
  useAutomationJobsStore.setState({ jobs: [] });
});

const ref = (id: string): LibraryDocumentRef => ({
  id, title: id, addedAt: 1, width: 100, height: 100, layerCount: 1, thumbnail: null,
  source: { kind: 'snapshot', tileDocumentId: `head-${id}`, fidelity: 'editable' },
});
const project: LibraryProject = { id: 'shop', name: 'Shop', createdAt: 10, updatedAt: 10, documents: [ref('a'), ref('b'), ref('c')] };
const job = (updatedAt: number) => ({
  id: 'job-1', status: 'completed', updatedAt, createdAt: 20,
  plan: {
    kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look-1', recipeVersion: 1,
    target: { kind: 'project', projectId: project.id },
    projectMethod: { projectCreatedAt: project.createdAt, targets: project.documents.map(doc => ({ documentRefId: doc.id })) },
  },
}) as unknown as AutomationJobRecord;
const ready = (ordinal: number, id: string) => ({ ordinal, documentRefId: id, status: 'succeeded', startedAt: 15, methodResult: { resultId: `r-${id}` } });

it('reads a held ready result as held, returns it to ready on release, and lets a later Keep win', async () => {
  const items = [ready(0, 'a'), ready(1, 'b'), ready(2, 'c')] as unknown as AutomationJobItem[];
  const listItems = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
  setHold(project, 'job-1', 1, 'b', true);
  useAutomationJobsStore.setState({ jobs: [job(30)] });
  const { result, rerender } = renderHook(() => useProjectPhotoLookSnapshot(project));
  await waitFor(() => expect(result.current.resolvedStates.get('b')).toBe('held'));
  expect(vi.mocked(loadHoldsWithAsides)).toHaveBeenCalledWith(project, 'job-1', expect.any(Function));
  expect(result.current.resolvedStates.get('a')).toBe('ready');
  expect(result.current.resolvedStates.get('c')).toBe('ready');
  // The recorded states that exports and counts read never see the hold.
  const heldStates = result.current.states;
  expect([...heldStates]).toEqual([['a', 'ready'], ['b', 'ready'], ['c', 'ready']]);

  act(() => { setHold(project, 'job-1', 1, 'b', false); });
  expect(result.current.resolvedStates.get('b')).toBe('ready');
  expect(result.current.resolvedStates).toBe(result.current.states);
  expect([...result.current.states]).toEqual([...heldStates]);

  act(() => { setHold(project, 'job-1', 1, 'b', true); });
  expect(result.current.resolvedStates.get('b')).toBe('held');
  // A hold on an ordinal now aimed at another photo does not hold this one.
  act(() => { setHold(project, 'job-1', 1, 'b', false); setHold(project, 'job-1', 1, 'a', true); });
  expect(result.current.resolvedStates.get('a')).toBe('ready');
  act(() => { setHold(project, 'job-1', 1, 'a', false); setHold(project, 'job-1', 1, 'b', true); });

  listItems.mockResolvedValue({ items: [ready(0, 'a'), {
    ordinal: 1, documentRefId: 'b', status: 'succeeded', startedAt: 15,
    methodKeep: { state: 'kept', publication: { headTileDocumentId: 'head-b' } },
  }, ready(2, 'c')] as unknown as AutomationJobItem[], corruptCount: 0 });
  act(() => { useAutomationJobsStore.setState({ jobs: [job(40)] }); });
  rerender();
  await waitFor(() => expect(result.current.resolvedStates.get('b')).toBe('kept'));
});

it('shows a held photo as Held on its tile and under the Held filter only', () => {
  const { container } = render(<ProjectGridLookState state="held" />);
  expect(container.querySelector('[data-project-look-state="held"]')?.textContent).toBe('Held');
  // Its own grey glyph (ring with a pause mark), never the blue dashed ring of a ready draft.
  const glyph = container.querySelector('[data-project-look-glyph="held"]');
  expect(glyph?.getAttribute('class')).toContain('text-secondary');
  expect(glyph?.querySelector('path')).not.toBeNull();

  const states = new Map([['a', 'ready'], ['b', 'held'], ['c', 'ready']] as const);
  const ids = (lookState: 'held' | 'ready') =>
    filterProjectPhotos(project.documents, { ...EMPTY_PROJECT_PHOTO_QUERY, lookState }, states).map(doc => doc.id);
  expect(ids('held')).toEqual(['b']);
  expect(ids('ready')).toEqual(['a', 'c']);
  expect(projectPhotoActiveFilters({ ...EMPTY_PROJECT_PHOTO_QUERY, lookState: 'held' })[0]?.label).toBe(PROJECT_PHOTO_QUERY_COPY.heldLook);
});

it('resolves busy-scene, uncertain, and storage-full hold reasons from job items', async () => {
  const items = [
    {
      ordinal: 0,
      documentRefId: 'a',
      status: 'skipped',
      startedAt: 15,
      methodFailureJson: JSON.stringify({ failures: ['not-separated'], subjectRoute: 'busy-scene' }),
    },
    {
      ordinal: 1,
      documentRefId: 'b',
      status: 'uncertain',
      startedAt: 15,
    },
    {
      ordinal: 2,
      documentRefId: 'c',
      status: 'skipped',
      startedAt: 15,
      skipReason: 'Not enough room for prepared results on this device. Results from other runs are using 400 MB.',
    },
  ] as unknown as AutomationJobItem[];
  vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [job(99)] });

  const busy = renderHook(() => useProjectPhotoHoldReason(project.id, 'a', true));
  const interrupted = renderHook(() => useProjectPhotoHoldReason(project.id, 'b', true));
  const storageFull = renderHook(() => useProjectPhotoHoldReason(project.id, 'c', true));

  await waitFor(() => {
    expect(busy.result.current?.short).toBe('Busy background');
    expect(interrupted.result.current?.short).toBe('Interrupted');
    expect(storageFull.result.current?.short).toBe('No room left');
  });
});

it('keeps the same maps for 500 photos when a status tick changes no state, and new ones when it does', async () => {
  const large: LibraryProject = { ...project, id: 'large', documents: Array.from({ length: 500 }, (_, index) => ref(`p${index}`)) };
  const run = (updatedAt: number) => { const base = job(updatedAt); return { ...base, plan: { ...base.plan,
    target: { kind: 'project', projectId: large.id }, projectMethod: { ...base.plan.projectMethod, targets: large.documents.map(doc => ({ documentRefId: doc.id })) } } } as unknown as AutomationJobRecord; };
  let items = large.documents.map((doc, ordinal) => ready(ordinal, doc.id)) as unknown as AutomationJobItem[];
  const listItems = vi.spyOn(automationJobsDatabase, 'listItems').mockImplementation(async () => ({ items, corruptCount: 0 }));
  setHold(large, 'job-1', 1, 'p1', true);
  useAutomationJobsStore.setState({ jobs: [run(30)], hydrationState: 'ready' });
  const { result } = renderHook(() => useProjectPhotoLookSnapshot(large));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(result.current.resolvedStates.get('p1')).toBe('held');
  const before = result.current;
  act(() => useAutomationJobsStore.setState({ jobs: [run(31)] }));
  await waitFor(() => expect(result.current.status).toBe('ready'));
  expect(listItems).toHaveBeenCalledTimes(2);
  expect(result.current.states).toBe(before.states);
  expect(result.current.resolvedStates).toBe(before.resolvedStates);
  items = items.map((item, ordinal) => ordinal === 2 ? { ...item, status: 'skipped', methodResult: undefined } as unknown as AutomationJobItem : item);
  act(() => useAutomationJobsStore.setState({ jobs: [run(32)] }));
  await waitFor(() => expect(result.current.resolvedStates.get('p2')).toBe('needs-check'));
  expect(result.current.states).not.toBe(before.states);
});
