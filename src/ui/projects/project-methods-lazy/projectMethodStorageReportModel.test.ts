import { describe, expect, it } from 'vitest';
import {
  PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE,
  type ProjectMethodStorageReclaimReport,
} from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import { PROJECT_METHOD_STORAGE_REPORT_COPY as COPY, projectMethodStorageReportView } from './projectMethodStorageReportModel';
import { formatPreparedResultBytes } from './projectMethodStorageFullCopy';

const MB = 1024 ** 2;
const GB = 1024 ** 3;

function report(overrides: Partial<ProjectMethodStorageReclaimReport> = {}): ProjectMethodStorageReclaimReport {
  return {
    generatedAt: 1,
    totalBytes: 0, keepBytes: 0, reclaimableBytes: 0,
    keepByCause: { 'active-job': 0, 'keep-in-flight': 0, ready: 0 },
    byReason: { 'project-deleted': 0, 'job-ended': 0, kept: 0, superseded: 0 },
    reclaimable: [],
    unreadable: { jobs: 0, items: 0 },
    ...overrides,
  };
}

const mixed = report({
  totalBytes: 2 * GB + 30 * MB,
  keepBytes: 2 * GB,
  keepByCause: { 'active-job': GB, 'keep-in-flight': 0, ready: GB },
  reclaimableBytes: 30 * MB,
  byReason: { 'project-deleted': 0, 'job-ended': 20 * MB, kept: 0, superseded: 10 * MB },
  reclaimable: [
    { reason: 'job-ended', jobId: 'job-internal-1', projectId: 'proj-internal', ordinals: [0, 2], bytes: 15 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'] },
    { reason: 'job-ended', jobId: 'job-internal-2', projectId: 'proj-internal', ordinals: [1], bytes: 5 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'] },
    { reason: 'superseded', jobId: 'job-internal-3', projectId: 'proj-internal', ordinals: [4], bytes: 10 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.superseded },
  ],
});

describe('projectMethodStorageReportView', () => {
  it('states the total, the held and the freeable bytes in the storage-limit units', () => {
    const view = projectMethodStorageReportView(mixed);
    expect(view.total).toBe('Prepared results use 2.0 GB on this device.');
    expect(view.held).toEqual({
      line: '2.0 GB is held back.',
      parts: [
        { key: 'ready', label: COPY.held.ready, size: '1.0 GB' },
        { key: 'active-job', label: COPY.held['active-job'], size: '1.0 GB' },
      ],
    });
    expect(view.freeable?.line).toBe('30 MB could be freed.');
  });

  it('lists each reason with a size and every row under it, consequences once per reason', () => {
    const view = projectMethodStorageReportView(mixed);
    expect(view.freeable?.reasons.map(reason => [reason.key, reason.label, reason.size])).toEqual([
      ['job-ended', COPY.reason['job-ended'], '20 MB'],
      ['superseded', COPY.reason.superseded, '10 MB'],
    ]);
    const ended = view.freeable!.reasons[0]!;
    expect(ended.rows).toEqual(['2 photos, 15 MB', '1 photo, 5 MB']);
    expect(ended.consequences).toEqual([PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended']]);
    expect(view.freeable!.reasons[1]!.consequences).toEqual([PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.superseded]);
  });

  it('never shows internal ids or reason keys', () => {
    const text = JSON.stringify(projectMethodStorageReportView(mixed), (key, value) => key === 'key' ? undefined : value);
    for (const id of ['job-internal', 'proj-internal', 'job-ended', 'active-job', 'keep-in-flight', 'superseded', 'project-deleted']) {
      expect(text).not.toContain(id);
    }
  });

  it('says plainly when nothing is stored, and has no freeable part', () => {
    const view = projectMethodStorageReportView(report());
    expect(view.total).toBe(COPY.empty);
    expect(view.held).toBeNull();
    expect(view.freeable).toBeNull();
    expect(view.unreadable).toBeNull();
  });

  it('says when nothing can be freed yet', () => {
    const view = projectMethodStorageReportView(report({ totalBytes: GB, keepBytes: GB, keepByCause: { 'active-job': 0, 'keep-in-flight': 0, ready: GB } }));
    expect(view.freeable).toBeNull();
    expect(view.nothingToFree).toBe(COPY.nothingToFree);
  });

  it('counts unreadable records without guessing their size', () => {
    expect(projectMethodStorageReportView(report({ unreadable: { jobs: 1, items: 2 } })).unreadable)
      .toBe('3 saved records couldn’t be read, so they aren’t counted.');
    expect(projectMethodStorageReportView(report({ unreadable: { jobs: 0, items: 1 } })).unreadable)
      .toBe('1 saved record couldn’t be read, so it isn’t counted.');
  });

  it('names the project and look on each reclaimable row when present, with clean fallbacks', () => {
    const named = report({
      totalBytes: 60 * MB,
      reclaimableBytes: 60 * MB,
      byReason: { 'project-deleted': 20 * MB, 'job-ended': 30 * MB, kept: 10 * MB, superseded: 0 },
      reclaimable: [
        {
          reason: 'project-deleted', jobId: 'j1', projectId: 'p1', lookName: 'Studio White',
          ordinals: [0, 1, 2], bytes: 15 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['project-deleted'],
        },
        {
          reason: 'project-deleted', jobId: 'j2', projectId: 'p2',
          ordinals: [0], bytes: 5 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['project-deleted'],
        },
        {
          reason: 'job-ended', jobId: 'j3', projectId: 'p3', projectName: 'Spring Shoes', lookName: 'Clean Cutout',
          ordinals: [0, 1], bytes: 20 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
        },
        {
          reason: 'job-ended', jobId: 'j4', projectId: 'p4', projectName: 'Autumn Bags',
          ordinals: [0], bytes: 10 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
        },
        {
          reason: 'kept', jobId: 'j5', projectId: 'p5', lookName: 'Warm Matte',
          ordinals: [0], bytes: 10 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE.kept,
        },
      ],
    });
    const view = projectMethodStorageReportView(named);
    const byReason = new Map(view.freeable!.reasons.map(item => [item.key, item.rows]));
    expect(byReason.get('project-deleted')).toEqual([
      'Deleted project · Studio White — 3 photos, 15 MB',
      '1 photo, 5 MB',
    ]);
    expect(byReason.get('job-ended')).toEqual([
      'Spring Shoes · Clean Cutout — 2 photos, 20 MB',
      'Autumn Bags — 1 photo, 10 MB',
    ]);
    expect(byReason.get('kept')).toEqual([
      'Warm Matte — 1 photo, 10 MB',
    ]);
  });

  it('handles whitespace-only and odd-character project/look names cleanly', () => {
    const odd = report({
      totalBytes: 25 * MB,
      reclaimableBytes: 25 * MB,
      byReason: { 'project-deleted': 0, 'job-ended': 25 * MB, kept: 0, superseded: 0 },
      reclaimable: [
        {
          reason: 'job-ended', jobId: 'j1', projectId: 'p1', projectName: '   ', lookName: '\t\n',
          ordinals: [0], bytes: 10 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
        },
        {
          reason: 'job-ended', jobId: 'j2', projectId: 'p2', projectName: '  Café & “Bags” — 100%  ', lookName: '  Bright / #2  ',
          ordinals: [0, 1], bytes: 15 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
        },
      ],
    });
    const view = projectMethodStorageReportView(odd);
    expect(view.freeable?.reasons[0]?.rows).toEqual([
      '1 photo, 10 MB',
      'Café & “Bags” — 100% · Bright / #2 — 2 photos, 15 MB',
    ]);
  });

  it('switches from MB to GB right at the 0.1 GB boundary', () => {
    expect(formatPreparedResultBytes(Math.floor(0.1 * GB) - 1)).toBe('102 MB');
    expect(formatPreparedResultBytes(Math.ceil(0.1 * GB))).toBe('0.1 GB');
  });

  it.fails('formats zero bytes as "0 MB" rather than "1 MB" and guards non-finite sizes', () => {
    // Defect at src/ui/projects/project-methods-lazy/projectMethodStorageFullCopy.ts:11-14:
    // formatPreparedResultBytes(0) returns "1 MB" (unlike formatRoomBytes(0) -> "0 MB") and returns "NaN MB"
    // for non-finite inputs, so a 0-byte reclaimable row alongside another row renders "1 photo, 1 MB".
    expect(formatPreparedResultBytes(0)).toBe('0 MB');
    expect(formatPreparedResultBytes(Number.NaN)).toBe('0 MB');

    const withZeroRow = report({
      totalBytes: 10 * MB,
      reclaimableBytes: 10 * MB,
      byReason: { 'project-deleted': 0, 'job-ended': 10 * MB, kept: 0, superseded: 0 },
      reclaimable: [
        {
          reason: 'job-ended', jobId: 'j-zero', projectId: 'p1', projectName: 'Empty Run',
          ordinals: [0], bytes: 0, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
        },
        {
          reason: 'job-ended', jobId: 'j-full', projectId: 'p1', projectName: 'Full Run',
          ordinals: [1], bytes: 10 * MB, consequence: PROJECT_METHOD_STORAGE_RECLAIM_CONSEQUENCE['job-ended'],
        },
      ],
    });
    expect(projectMethodStorageReportView(withZeroRow).freeable?.reasons[0]?.rows[0]).toBe('Empty Run — 1 photo, 0 MB');
  });
});
