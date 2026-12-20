// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  classifyProjectMethodStorage,
  type ProjectMethodStorageReclaimItem,
  type ProjectMethodStorageReclaimJob,
  type ProjectMethodStorageReclaimReport,
} from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { PROJECT_METHOD_STORAGE_RELEASE_COPY as RELEASE_COPY } from './projectMethodStorageFullCopy';
import { useProjectMethodStorageRelease } from './projectMethodStorageRelease';
import { ProjectMethodStorageReport } from './ProjectMethodStorageReport';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as REPORT_COPY, projectMethodStorageReportView } from './projectMethodStorageReportModel';

afterEach(cleanup);

const HELD_A = 2 * 1024 ** 3;
const HELD_B = 512 * 1024 ** 2;

describe('useProjectMethodStorageRelease races and project switching', () => {
  // DEFECT: projectMethodStorageRelease.ts:37-40 guards `onFree` with React state `if (pending) return;`
  // instead of a ref. Calling `onFree` twice synchronously (e.g. a double-click before React re-renders)
  // triggers two concurrent destructive `releaseStoppedRunCandidates` calls.
  it.fails('prevents two rapid clicks on onFree from starting two concurrent releases', async () => {
    let resolveFree!: (value: { runs: number; results: number; bytes: number }) => void;
    const release = vi.fn(async (_projectId: string, options?: { readonly dryRun?: boolean }) => {
      if (options?.dryRun) return { runs: 1, results: 3, bytes: HELD_A };
      return new Promise<{ runs: number; results: number; bytes: number }>(resolve => {
        resolveFree = resolve;
      });
    });

    const database = { releaseStoppedRunCandidates: release };
    const { result } = renderHook(() => useProjectMethodStorageRelease(database, 'proj-a', true, 1));
    await waitFor(() => expect(result.current.offer).toMatchObject({ bytes: HELD_A, pending: false }));

    const onFree = result.current.offer!.onFree;
    await act(async () => {
      onFree();
      onFree();
      await Promise.resolve();
    });

    const realCalls = release.mock.calls.filter(([, options]) => !options?.dryRun);
    expect(realCalls).toHaveLength(1);

    resolveFree({ runs: 1, results: 3, bytes: HELD_A });
    await waitFor(() => expect(result.current.offer?.pending).toBe(false));
  });

  // DEFECT: projectMethodStorageRelease.ts:29-54 never clears `message` when `projectId` changes
  // and its in-flight `onFree` completion checks only `mounted.current` (not `projectId`), so
  // freeing stopped runs on Project A leaks Project A's freed-bytes message onto Project B.
  it.fails('does not leak an in-flight onFree status message from project A onto project B after switching projects', async () => {
    let resolveFreeA!: (value: { runs: number; results: number; bytes: number }) => void;
    const release = vi.fn(async (projectId: string, options?: { readonly dryRun?: boolean }) => {
      if (options?.dryRun) {
        return projectId === 'proj-a'
          ? { runs: 1, results: 2, bytes: HELD_A }
          : { runs: 1, results: 1, bytes: HELD_B };
      }
      return new Promise<{ runs: number; results: number; bytes: number }>(resolve => {
        resolveFreeA = resolve;
      });
    });

    const database = { releaseStoppedRunCandidates: release };
    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string }) => useProjectMethodStorageRelease(database, projectId, true, 1),
      { initialProps: { projectId: 'proj-a' } },
    );

    await waitFor(() => expect(result.current.offer).toMatchObject({ bytes: HELD_A, pending: false }));
    act(() => result.current.offer!.onFree());

    // Switch to project B while project A's Free… is still in flight.
    rerender({ projectId: 'proj-b' });
    await waitFor(() => expect(result.current.offer).toMatchObject({ bytes: HELD_B }));

    // Project A finishes afterward; its message must not appear on project B.
    await act(async () => {
      resolveFreeA({ runs: 1, results: 2, bytes: HELD_A });
      await Promise.resolve();
    });

    expect(result.current.message).not.toBe(RELEASE_COPY.freed(HELD_A));
    expect(result.current.message).toBeNull();
  });
});

describe('Storage report edge cases (empty, zero bytes, duplicate candidateId, large sizes, refresh race)', () => {
  it('handles zero-byte candidates, duplicate candidateIds, multi-GB totals, and whitespace-only names cleanly', () => {
    const head = { headTileDocumentId: 'tile-1', revisionAtAdd: 1, versionCount: 0 };
    const job1 = {
      id: 'job-1',
      createdAt: 10,
      status: 'cancelled',
      plan: {
        kind: PROJECT_METHOD_JOB_KIND,
        target: { kind: 'project', projectId: 'p1', projectName: '   ' },
        recipeSnapshot: { name: '  \t  ' },
        projectMethod: {
          projectCreatedAt: 1,
          versionJson: JSON.stringify({ definition: { name: '   ' } }),
          targets: [
            { documentRefId: 'd0', ...head, sourceJson: '{}' },
            { documentRefId: 'd1', ...head, sourceJson: '{}' },
            { documentRefId: 'd2', ...head, sourceJson: '{}' },
          ],
        },
      },
    } as unknown as ProjectMethodStorageReclaimJob;
    const huge = 3 * 1024 ** 3;
    const items: ProjectMethodStorageReclaimItem[] = [
      { ordinal: 0, documentRefId: 'd0', methodResult: { candidateId: 'dup-id', payloadDigest: 'a'.repeat(64), storageBytes: huge, executionJson: '{}' } },
      // Duplicate candidateId must be counted only once.
      { ordinal: 1, documentRefId: 'd1', methodResult: { candidateId: 'dup-id', payloadDigest: 'a'.repeat(64), storageBytes: huge, executionJson: '{}' } },
      // Zero-byte result still preserves accounting invariants.
      { ordinal: 2, documentRefId: 'd2', methodResult: { candidateId: 'zero-id', payloadDigest: 'b'.repeat(64), storageBytes: 0, executionJson: '{}' } },
    ];

    const report = classifyProjectMethodStorage({
      jobs: [job1],
      itemsByJob: new Map([['job-1', items]]),
      liveProjects: new Map([['p1', 1]]),
      projectNames: new Map([['p1', '   ']]),
      now: 42,
    });

    expect(report.totalBytes).toBe(huge);
    expect(report.reclaimableBytes).toBe(huge);
    expect(report.keepBytes).toBe(0);
    expect(report.reclaimable).toHaveLength(1);
    expect(report.reclaimable[0]?.projectName).toBeUndefined();
    expect(report.reclaimable[0]?.lookName).toBeUndefined();

    const view = projectMethodStorageReportView({ ...report, unreadable: { jobs: 1, items: 0 } });
    expect(view.unreadable).toBe(REPORT_COPY.unreadable(1));
    expect(view.freeable?.reasons).toHaveLength(1);
    expect(view.freeable?.reasons[0]?.rows[0]).toContain('2 photos');
  });

  it('ignores an out-of-order storage report load when refreshKey advances', async () => {
    let resolveFirst!: (report: ProjectMethodStorageReclaimReport) => void;
    let resolveSecond!: (report: ProjectMethodStorageReclaimReport) => void;
    let calls = 0;
    const load = vi.fn(() => new Promise<ProjectMethodStorageReclaimReport>(resolve => {
      calls++;
      if (calls === 1) resolveFirst = resolve;
      else resolveSecond = resolve;
    }));

    const emptyReport: ProjectMethodStorageReclaimReport = {
      generatedAt: 1,
      totalBytes: 0,
      keepBytes: 0,
      keepByCause: { 'active-job': 0, 'keep-in-flight': 0, ready: 0 },
      reclaimableBytes: 0,
      reclaimable: [],
      byReason: { 'project-deleted': 0, 'job-ended': 0, kept: 0, superseded: 0 },
      unreadable: { jobs: 0, items: 0 },
    };
    const nonEmptyReport: ProjectMethodStorageReclaimReport = {
      ...emptyReport,
      totalBytes: 1024 * 1024,
      keepBytes: 1024 * 1024,
      keepByCause: { 'active-job': 0, 'keep-in-flight': 0, ready: 1024 * 1024 },
    };

    const { rerender } = render(<ProjectMethodStorageReport load={load} refreshKey={1} />);
    expect(screen.getByRole('status').textContent).toBe(REPORT_COPY.loading);

    rerender(<ProjectMethodStorageReport load={load} refreshKey={2} />);
    await act(async () => {
      resolveSecond(nonEmptyReport);
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText(REPORT_COPY.nothingToFree)).toBeTruthy());

    // First (stale) load resolves late and must not overwrite the newer report.
    await act(async () => {
      resolveFirst(emptyReport);
      await Promise.resolve();
    });
    expect(screen.getByText(REPORT_COPY.nothingToFree)).toBeTruthy();
    expect(screen.queryByText(REPORT_COPY.empty)).toBeNull();
  });
});
