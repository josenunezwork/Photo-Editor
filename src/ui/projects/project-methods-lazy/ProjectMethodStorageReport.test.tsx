// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import {
  PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE,
  type ProjectMethodStorageReclaimReport,
} from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import { ProjectMethodStorageReport } from './ProjectMethodStorageReport';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as COPY } from './projectMethodStorageReportModel';

afterEach(cleanup);

const MB = 1024 ** 2;
const report: ProjectMethodStorageReclaimReport = {
  generatedAt: 1, totalBytes: 70 * MB, keepBytes: 40 * MB, reclaimableBytes: 30 * MB,
  keepByCause: { 'active-job': 0, 'keep-in-flight': 0, ready: 40 * MB },
  byReason: { 'project-deleted': 0, 'job-ended': 0, kept: 30 * MB, superseded: 0 },
  reclaimable: [{ reason: 'kept', jobId: 'job-1', projectId: 'p', ordinals: [0, 1, 2], bytes: 30 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.kept }],
  unreadable: { jobs: 0, items: 0 },
};

it('reads the report once and shows totals, causes, reasons and consequences with no delete control', async () => {
  const load = vi.fn(async () => report);
  render(<ProjectMethodStorageReport load={load} />);
  expect(screen.getByRole('status').textContent).toBe(COPY.loading);
  expect(await screen.findByText('Prepared results use 70 MB on this device.')).toBeTruthy();
  expect(screen.getByText('40 MB is held back.')).toBeTruthy();
  expect(screen.getByText(COPY.held.ready)).toBeTruthy();
  expect(screen.getByText('30 MB could be freed.')).toBeTruthy();
  expect(screen.getByText(COPY.reason.kept)).toBeTruthy();
  expect(screen.getByText('3 photos, 30 MB')).toBeTruthy();
  expect(screen.getByText(PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.kept)).toBeTruthy();
  expect(screen.queryByRole('button')).toBeNull();
  expect(load).toHaveBeenCalledTimes(1);
});

it('says the read failed without changing anything', async () => {
  render(<ProjectMethodStorageReport load={() => Promise.reject(new Error('blocked'))} />);
  expect((await screen.findByRole('alert')).textContent).toBe(COPY.failed);
});
