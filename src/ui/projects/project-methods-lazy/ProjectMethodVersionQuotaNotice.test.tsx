// @vitest-environment jsdom
import { cleanup, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_METHOD_LIMITS } from '@/lib/automation/generalImage/methodTypes';
import { readReferencedProjectMethodDigests } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { SavedProjectMethod, SavedProjectMethodVersion } from './projectMethodFlow';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';

const listJobs = vi.hoisted(() => vi.fn<() => Promise<{ jobs: AutomationJobRecord[]; corruptCount: number }>>());
const listItems = vi.hoisted(() => vi.fn<(jobId: string) => Promise<{ items: AutomationJobItem[]; corruptCount: number }>>());

vi.mock('@/lib/automation/project/jobs/database', () => ({
  automationJobsDatabase: {
    list: listJobs,
    listItems,
  },
}));

const { ProjectMethodVersionQuotaNotice, useLookVersionSlotBlocked } = await import('./ProjectMethodVersionQuotaNotice');

afterEach(() => {
  cleanup();
  listJobs.mockReset();
  listItems.mockReset();
});

function digest(index: number): string {
  return index.toString(16).padStart(64, '0');
}

function versionEntry(
  index: number,
  options: { readonly schema?: string; readonly stale?: boolean; readonly name?: string } = {},
): SavedProjectMethodVersion {
  return {
    version: {
      methodId: 'look-1',
      version: index + 1,
      contentDigest: digest(index + 1),
      definition: {
        schema: options.schema ?? 'general-image-method-v6',
        name: options.name ?? `Clean Studio v${index + 1}`,
      },
    } as unknown as SavedProjectMethodVersion['version'],
    proof: {
      trials: [{}, {}],
    } as unknown as SavedProjectMethodVersion['proof'],
    stale: options.stale ?? false,
  };
}

function savedLook(count: number, schema = 'general-image-method-v6'): SavedProjectMethod {
  return {
    methodId: 'look-1',
    name: 'Clean Studio',
    versions: Array.from({ length: count }, (_, index) => versionEntry(index, { schema })),
  };
}

function methodJobRecord(id: string, contentDigest: string, status: AutomationJobRecord['status']): AutomationJobRecord {
  return {
    id,
    status,
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      recipeId: 'look-1',
      target: { kind: 'project', projectId: 'project-1' },
      projectMethod: {
        versionJson: JSON.stringify({ contentDigest }),
      },
    },
  } as unknown as AutomationJobRecord;
}

describe('ProjectMethodVersionQuotaNotice', () => {
  it('toggles the version panel, hides the protected latest version, and passes the clicked older version to onDeleteVersion', () => {
    const base = savedLook(3);
    const onDeleteVersion = vi.fn();
    render(
      <ProjectMethodVersionQuotaNotice
        base={base}
        mode="before-trial"
        onDeleteVersion={onDeleteVersion}
      />,
    );

    expect(screen.getByRole('status').textContent).toBe(COPY.versionSlotWarning(GENERAL_IMAGE_METHOD_LIMITS.projectVersions));
    const toggle = screen.getByRole('button', { name: COPY.manageVersions });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/Clean Studio v1/)).toBeTruthy();
    expect(screen.getByText(/Clean Studio v2/)).toBeTruthy();
    expect(screen.queryByText(/Clean Studio v3/)).toBeNull();

    const deleteButtons = screen.getAllByRole('button', { name: COPY.deleteVersion });
    expect(deleteButtons).toHaveLength(2);
    fireEvent.click(deleteButtons[0]!);
    expect(onDeleteVersion).toHaveBeenCalledExactlyOnceWith(base.versions[0]!.version);
  });

  it('shows the empty-deletable fallback when only the protected version exists', () => {
    render(
      <ProjectMethodVersionQuotaNotice
        base={savedLook(1)}
        mode="quota-blocked"
        onDeleteVersion={vi.fn()}
      />,
    );
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.manageVersions }));
    expect(screen.getByText(COPY.manageVersionsNoneDeletable)).toBeTruthy();
  });
});

describe('useLookVersionSlotBlocked and readReferencedProjectMethodDigests', () => {
  it('reports not blocked under the 12-version limit without querying the jobs database', () => {
    const base = savedLook(GENERAL_IMAGE_METHOD_LIMITS.projectVersions - 1);
    const { result } = renderHook(() => useLookVersionSlotBlocked('project-1', base));
    expect(result.current).toBe(false);
    expect(listJobs).not.toHaveBeenCalled();
  });

  it('reports not blocked at 12 versions when at least one older v6 version is unreferenced, and blocked when all 11 older versions are referenced', async () => {
    const limit = GENERAL_IMAGE_METHOD_LIMITS.projectVersions;
    const base = savedLook(limit);

    // 10 older versions referenced -> 1 prunable -> not blocked.
    listJobs.mockResolvedValueOnce({
      jobs: Array.from({ length: limit - 2 }, (_, index) => methodJobRecord(`job-${index}`, digest(index + 1), 'running')),
      corruptCount: 0,
    });
    const unblocked = renderHook(() => useLookVersionSlotBlocked('project-1', base));
    await waitFor(() => expect(listJobs).toHaveBeenCalledTimes(1));
    expect(unblocked.result.current).toBe(false);

    // All 11 older versions referenced -> 0 prunable -> blocked.
    listJobs.mockResolvedValueOnce({
      jobs: Array.from({ length: limit - 1 }, (_, index) => methodJobRecord(`job-${index}`, digest(index + 1), 'running')),
      corruptCount: 0,
    });
    const blocked = renderHook(() => useLookVersionSlotBlocked('project-1', base));
    await waitFor(() => expect(blocked.result.current).toBe(true));
  });

  it('fails closed (blocked) when database.list() rejects', async () => {
    const base = savedLook(GENERAL_IMAGE_METHOD_LIMITS.projectVersions);
    listJobs.mockRejectedValueOnce(new Error('IndexedDB unavailable'));
    const { result } = renderHook(() => useLookVersionSlotBlocked('project-1', base));
    await waitFor(() => expect(result.current).toBe(true));
  });

  it.fails('returns null from readReferencedProjectMethodDigests when database.list() reports corruptCount > 0', async () => {
    // Defect at src/lib/automation/project/jobs/projectMethodCoverage.ts:368:
    // `const { jobs } = await database.list()` discards `corruptCount` instead of returning null,
    // violating the fail-closed contract documented at projectMethodCoverage.ts:358.
    const db = {
      list: async () => ({ jobs: [] as AutomationJobRecord[], corruptCount: 1 }),
      listItems: async () => ({ items: [] as AutomationJobItem[], corruptCount: 0 }),
    };
    expect(await readReferencedProjectMethodDigests('project-1', 'look-1', db)).toBeNull();
  });

  it.fails('reports useLookVersionSlotBlocked as true when database.list() reports corruptCount > 0', async () => {
    // Defect at src/lib/automation/project/jobs/projectMethodCoverage.ts:368 surfaced in ProjectMethodVersionQuotaNotice.tsx:16:
    // "an unreadable run list counts as all used" — but because corruptCount is ignored, useLookVersionSlotBlocked
    // stays false and allows pruning older versions that unreadable runs may still reference.
    const base = savedLook(GENERAL_IMAGE_METHOD_LIMITS.projectVersions);
    listJobs.mockResolvedValueOnce({ jobs: [], corruptCount: 1 });
    const { result } = renderHook(() => useLookVersionSlotBlocked('project-1', base));
    await waitFor(() => expect(listJobs).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(result.current).toBe(true);
  });
});
