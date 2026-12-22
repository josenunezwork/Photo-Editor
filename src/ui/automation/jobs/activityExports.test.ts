import { describe, expect, it, vi } from 'vitest';
import { projectExportReceiptStatus, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryProject } from '@/lib/library/types';
import { PROJECT_EXPORT_ACTIVITY_COPY } from '@/ui/hub/projectExportActivityCopy';
import type { RunningProjectExport } from '@/ui/projects/runningProjectExports';
import { activityExportRows } from './activityExports';
import { ACTIVITY_EXPORT_WINDOW_MS } from './activityExportWindow';

const NOW = 1_800_000_000_000;
const project: LibraryProject = { id: 'p1', name: 'Catalogue', createdAt: 7, updatedAt: 7, documents: [] };
const other: LibraryProject = { id: 'p2', name: 'Lockers', createdAt: 9, updatedAt: 9, documents: [] };
const receipt = (id: string, at: number, overrides: Partial<ProjectExportReceipt> = {}): ProjectExportReceipt => ({
  id, projectId: 'p1', projectCreatedAt: 7, at, delivery: 'folder', total: 40, requested: 12, failed: 0, unrequested: 28,
  outcome: 'stopped', ...overrides,
});
const running = (overrides: Partial<RunningProjectExport> = {}): RunningProjectExport => ({
  id: 'run', projectId: 'p1', projectCreatedAt: 7, processed: 14, total: 40, stopping: false, stop: vi.fn(), ...overrides,
});

describe('activityExportRows', () => {
  it('keeps only the last 24 hours, newest first, each line the Recents summary verbatim', () => {
    const recent = receipt('a', NOW - 60_000);
    const older = receipt('b', NOW - ACTIVITY_EXPORT_WINDOW_MS + 1, { outcome: 'completed', requested: 40, unrequested: 0 });
    const rows = activityExportRows([older, receipt('c', NOW - ACTIVITY_EXPORT_WINDOW_MS), recent], [], [project], NOW, null);
    expect(rows.map(row => row.key)).toEqual(['a', 'b']);
    expect(rows[0]).toMatchObject({ kind: 'finished', at: recent.at, project: { id: 'p1', name: 'Catalogue' },
      line: PROJECT_EXPORT_ACTIVITY_COPY.summary(recent, projectExportReceiptStatus(recent)) });
    expect(rows[1]!.line).toBe(PROJECT_EXPORT_ACTIVITY_COPY.summary(older, 'complete'));
  });

  it('puts running exports first as "Exporting 14 of 40" and hides their receipt while they run', () => {
    const live = running();
    const rows = activityExportRows([receipt('run', NOW - 1000), receipt('a', NOW - 2000)], [live], [project], NOW, null);
    expect(rows.map(row => [row.kind, row.key, row.line])).toEqual([
      ['running', 'run', 'Exporting 14 of 40'],
      ['finished', 'a', expect.any(String)],
    ]);
    expect(rows[0]).toMatchObject({ stopping: false, stop: live.stop });
  });

  it('gives no project to a deleted project or one that reused the id', () => {
    const rows = activityExportRows([receipt('a', NOW - 1000), receipt('b', NOW - 2000, { projectCreatedAt: 1 })], [],
      [{ ...project, deletedAt: 5 }], NOW, null);
    expect(rows.map(row => row.project)).toEqual([null, null]);
  });

  it('narrows to the project Activity is scoped to', () => {
    const rows = activityExportRows([receipt('a', NOW - 1000), receipt('b', NOW - 1000, { projectId: 'p2', projectCreatedAt: 9 })],
      [running({ projectId: 'p2', projectCreatedAt: 9 })], [project, other], NOW, 'p1');
    expect(rows.map(row => row.key)).toEqual(['a']);
  });
});
