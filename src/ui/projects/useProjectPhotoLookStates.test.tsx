// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useProjectPhotoLookStates } from './useProjectPhotoLookStates';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useAutomationJobsStore.setState({ jobs: [] });
});

it('skips item reads when a project has no look jobs and settles look states when jobs complete', async () => {
  const project: LibraryProject = {
    id: 'shop-1',
    name: 'Shop',
    createdAt: 100,
    updatedAt: 100,
    documents: [
      { id: 'p-kept', title: 'Kept', addedAt: 1, width: 1200, height: 1200, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'head-kept', fidelity: 'editable' } },
      { id: 'p-ready', title: 'Ready', addedAt: 2, width: 1200, height: 1200, layerCount: 1, thumbnail: null, source: { kind: 'snapshot', tileDocumentId: 'head-orig', fidelity: 'editable' } },
    ],
  };
  const job = {
    id: 'job-1',
    status: 'completed',
    updatedAt: 200,
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      recipeId: 'look-1',
      recipeVersion: 1,
      target: { kind: 'project', projectId: project.id },
      projectMethod: {
        projectCreatedAt: project.createdAt,
        targets: [{ documentRefId: 'p-kept' }, { documentRefId: 'p-ready' }],
      },
    },
  } as unknown as AutomationJobRecord;
  const items = [
    {
      ordinal: 0,
      documentRefId: 'p-kept',
      status: 'succeeded',
      startedAt: 150,
      methodKeep: { state: 'kept', publication: { headTileDocumentId: 'head-kept' } },
    },
    {
      ordinal: 1,
      documentRefId: 'p-ready',
      status: 'succeeded',
      startedAt: 150,
      methodResult: { resultId: 'res-1' },
    },
  ] as unknown as AutomationJobItem[];

  const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [] });

  const { result, rerender } = renderHook(({ current }) => useProjectPhotoLookStates(current), {
    initialProps: { current: project },
  });
  expect(result.current.size).toBe(0);
  expect(listItemsSpy).not.toHaveBeenCalled();

  useAutomationJobsStore.setState({ jobs: [job] });
  rerender({ current: project });

  await waitFor(() => {
    expect(result.current.get('p-kept')).toBe('kept');
    expect(result.current.get('p-ready')).toBe('ready');
  });
  expect(listItemsSpy).toHaveBeenCalledWith('job-1');
});
