// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { PROJECT_METHOD_COPY } from '@/lib/automation/project/jobs/projectMethodCopy';
import type { ProjectMethodStorageReclaimReport } from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import type { LibraryProject } from '@/lib/library/types';
import type { ProjectMethodResultRow } from './projectMethodFlow';
import { ProjectMethodNeedCheckGroups } from './ProjectMethodNeedCheckGroups';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as REPORT_COPY } from './projectMethodStorageReportModel';

const reportCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('@/lib/automation/project/jobs/projectMethodStorageReclaim', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodStorageReclaim')>(),
  projectMethodStorageReclaimReport: async (): Promise<ProjectMethodStorageReclaimReport> => {
    reportCalls.count += 1;
    return {
      generatedAt: 1, totalBytes: 40 * 1024 ** 2, keepBytes: 40 * 1024 ** 2, reclaimableBytes: 0,
      keepByCause: { 'active-job': 0, 'keep-in-flight': 0, ready: 40 * 1024 ** 2 },
      byReason: { 'project-deleted': 0, 'job-ended': 0, kept: 0, superseded: 0 },
      reclaimable: [], unreadable: { jobs: 0, items: 0 },
    };
  },
}));

afterEach(() => { cleanup(); reportCalls.count = 0; localStorage.clear(); });

const project: LibraryProject = {
  id: 'shop', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b'].map(id => ({
    id, title: `Photo ${id}`, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot' as const, tileDocumentId: `tile-${id}` },
  })),
};
const full = PROJECT_METHOD_COPY.storageLimit(1_982_909_180);
const rows: ProjectMethodResultRow[] = ['a', 'b'].map((id, ordinal) => ({ ordinal, documentRefId: id, state: 'needs-check', reason: full }));
const base = { jobId: 'job', project, rows, terminal: true, busy: false, connected: false };

function storageGroup(): HTMLElement {
  return document.querySelector<HTMLElement>('[data-project-method-check-group="storage-full"]')!;
}

it('puts a closed storage report in the storage-full group and reads storage only once it is opened', async () => {
  render(<ProjectMethodNeedCheckGroups {...base} />);
  const details = storageGroup().querySelector<HTMLDetailsElement>('details[data-project-method-storage-details]')!;
  expect(details).not.toBeNull();
  expect(details.open).toBe(false);
  expect(within(details).getByText(REPORT_COPY.heading)).toBeTruthy();
  expect(reportCalls.count).toBe(0);
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await within(details).findByText('Prepared results use 40 MB on this device.')).toBeTruthy();
  expect(within(details).getByText(REPORT_COPY.nothingToFree)).toBeTruthy();
  expect(reportCalls.count).toBe(1);
  expect(within(details).queryByRole('button')).toBeNull();
});

it('shows no storage report on another group', () => {
  const other = rows.map(row => ({ ...row, reason: PROJECT_METHOD_COPY.unavailableSource }));
  render(<ProjectMethodNeedCheckGroups {...base} rows={other} />);
  expect(screen.queryByText(REPORT_COPY.heading)).toBeNull();
});

it('reloads an open storage report when storageReportRefreshKey changes, and stays quiet while closed', async () => {
  const { rerender } = render(<ProjectMethodNeedCheckGroups {...base} storageReportRefreshKey="1:" />);
  expect(reportCalls.count).toBe(0);
  rerender(<ProjectMethodNeedCheckGroups {...base} storageReportRefreshKey="2:Freed 10 MB." />);
  expect(reportCalls.count).toBe(0);

  const details = storageGroup().querySelector<HTMLDetailsElement>('details[data-project-method-storage-details]')!;
  details.open = true;
  fireEvent(details, new Event('toggle'));
  expect(await within(details).findByText('Prepared results use 40 MB on this device.')).toBeTruthy();
  expect(reportCalls.count).toBe(1);

  rerender(<ProjectMethodNeedCheckGroups {...base} storageReportRefreshKey="2:Freed 20 MB." />);
  await vi.waitFor(() => expect(reportCalls.count).toBe(2));
});
