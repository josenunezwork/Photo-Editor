/**
 * Words for the read-only storage report: what prepared results hold on this device, what is held back and why,
 * and what could be freed and what a person would lose. Nothing here offers to delete; freeing stays with the
 * storage-full group's Free… action.
 */
import type {
  ProjectMethodStorageHeldCause,
  ProjectMethodStorageReclaimReason,
  ProjectMethodStorageReclaimReport,
  ProjectMethodStorageReclaimRow,
} from '@/lib/automation/project/jobs/projectMethodStorageReclaim';
import { countNoun } from '@/lib/shell/copyFormat';
import { formatPreparedResultBytes } from './projectMethodStorageFullCopy';

const HELD_ORDER: readonly ProjectMethodStorageHeldCause[] = ['ready', 'active-job', 'keep-in-flight'];
const REASON_ORDER: readonly ProjectMethodStorageReclaimReason[] = ['project-deleted', 'job-ended', 'kept', 'superseded'];

export const PROJECT_METHOD_STORAGE_REPORT_COPY = Object.freeze({
  heading: 'Storage on this device',
  loading: 'Checking storage…',
  failed: 'Couldn’t read storage on this device. Nothing was changed.',
  empty: 'No prepared results are stored on this device.',
  total: (bytes: number) => `Prepared results use ${formatPreparedResultBytes(bytes)} on this device.`,
  heldLine: (bytes: number) => `${formatPreparedResultBytes(bytes)} is held back.`,
  freeableLine: (bytes: number) => `${formatPreparedResultBytes(bytes)} could be freed.`,
  nothingToFree: 'Nothing can be freed yet.',
  held: Object.freeze({
    ready: 'Ready to keep',
    'active-job': 'Runs still going, paused or stopped part way',
    'keep-in-flight': 'Photos being kept or undone',
  } satisfies Record<ProjectMethodStorageHeldCause, string>),
  reason: Object.freeze({
    'project-deleted': 'From deleted projects',
    'job-ended': 'From runs that stopped',
    kept: 'Already kept',
    superseded: 'Replaced by a newer run',
  } satisfies Record<ProjectMethodStorageReclaimReason, string>),
  deletedProject: 'Deleted project',
  row: (photos: number, bytes: number) => `${countNoun(photos, 'photo')}, ${formatPreparedResultBytes(bytes)}`,
  unreadable: (records: number) => records === 1
    ? '1 saved record couldn’t be read, so it isn’t counted.'
    : `${countNoun(records, 'saved record')} couldn’t be read, so they aren’t counted.`,
});

const COPY = PROJECT_METHOD_STORAGE_REPORT_COPY;

export interface ProjectMethodStorageReportPart {
  readonly key: ProjectMethodStorageHeldCause;
  readonly label: string;
  readonly size: string;
}

export interface ProjectMethodStorageReportReason {
  readonly key: ProjectMethodStorageReclaimReason;
  readonly label: string;
  readonly size: string;
  /** One line per reclaimable row: project and look names when known, photo count and size. */
  readonly rows: readonly string[];
  /** The rows' consequence strings, each said once. */
  readonly consequences: readonly string[];
}

export interface ProjectMethodStorageReportView {
  readonly total: string;
  readonly held: { readonly line: string; readonly parts: readonly ProjectMethodStorageReportPart[] } | null;
  readonly freeable: { readonly line: string; readonly reasons: readonly ProjectMethodStorageReportReason[] } | null;
  readonly nothingToFree: string | null;
  readonly unreadable: string | null;
}

function formatReportRow(row: ProjectMethodStorageReclaimRow): string {
  const counts = COPY.row(row.ordinals.length, row.bytes);
  const project = row.projectName?.trim() || undefined;
  const look = row.lookName?.trim() || undefined;
  if (project && look) return `${project} · ${look} — ${counts}`;
  if (project) return `${project} — ${counts}`;
  if (look) return row.reason === 'project-deleted' ? `${COPY.deletedProject} · ${look} — ${counts}` : `${look} — ${counts}`;
  return counts;
}

export function projectMethodStorageReportView(report: ProjectMethodStorageReclaimReport): ProjectMethodStorageReportView {
  const unreadableCount = report.unreadable.jobs + report.unreadable.items;
  const unreadable = unreadableCount > 0 ? COPY.unreadable(unreadableCount) : null;
  if (report.totalBytes <= 0) return { total: COPY.empty, held: null, freeable: null, nothingToFree: null, unreadable };

  const parts = HELD_ORDER.filter(cause => report.keepByCause[cause] > 0)
    .map((cause): ProjectMethodStorageReportPart => ({ key: cause, label: COPY.held[cause], size: formatPreparedResultBytes(report.keepByCause[cause]) }));
  const held = report.keepBytes > 0 ? { line: COPY.heldLine(report.keepBytes), parts } : null;

  const reasons = REASON_ORDER.filter(reason => report.byReason[reason] > 0).map((reason): ProjectMethodStorageReportReason => {
    const rows = report.reclaimable.filter(row => row.reason === reason);
    return {
      key: reason,
      label: COPY.reason[reason],
      size: formatPreparedResultBytes(report.byReason[reason]),
      rows: rows.map(formatReportRow),
      consequences: [...new Set(rows.map(row => row.consequence))],
    };
  });
  const freeable = report.reclaimableBytes > 0 && reasons.length > 0 ? { line: COPY.freeableLine(report.reclaimableBytes), reasons } : null;
  return { total: COPY.total(report.totalBytes), held, freeable, nothingToFree: freeable ? null : COPY.nothingToFree, unreadable };
}
