import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';

/** Device-wide limit on stored prepared results; pinned by test to projectMethodStorage.ts. */
export const ROOM_LIMIT_BYTES = 4 * 1024 ** 3;
/** Minimum results from the active run before showing an estimate of how many more fit. */
export const ROOM_MIN_RESULTS_FOR_ESTIMATE = 20;
/** Show the "about N more results" line only once fewer than this many fit. */
export const ROOM_SHOW_FITS_UNDER = 200;

export interface RoomJob {
  readonly id: string;
  readonly projectId: string;
  /** Stored bytes for this run, or `null` when an older job record predates the byte counter. */
  readonly bytes: number | null;
  /** Stored prepared results counted on this run (`batchSummary.processed`). */
  readonly results: number;
  readonly paused: 'storage-full' | null;
  /** The browser itself refused the write; the app's own limit still had room. */
  readonly browserFull: boolean;
  /** The run has ended, so Review can clear what it still holds (the rule of `releasableProjectJob`). */
  readonly ended: boolean;
}

export interface RoomOtherProject {
  readonly projectId: string;
  readonly bytes: number;
}

export interface RoomState {
  readonly leftBytes: number;
  readonly fits: number | null;
  readonly showFits: boolean;
  readonly full: boolean;
  /** Full because the browser has no room, with no ended run here to clear: only space on the computer helps. */
  readonly needsComputerRoom: boolean;
  readonly waiting: number;
  readonly others: readonly RoomOtherProject[];
  readonly othersBytes: number;
}

export interface RoomForInput {
  readonly jobs: readonly RoomJob[];
  readonly projectId: string;
  readonly runJobId: string | null;
}

/** Projects every Look run's stored size and storage hold into the pure shape `roomFor` reads. */
export function roomJobsFrom(records: readonly AutomationJobRecord[]): RoomJob[] {
  const out: RoomJob[] = [];
  for (const record of records) {
    const { plan } = record;
    if (plan.kind !== 'project-method-v1' || plan.target.kind !== 'project' || !plan.projectMethod) continue;
    const summary = record.batchSummary;
    const results = summary ? Math.max(0, summary.processed) : 0;
    const bytes = summary
      ? (typeof summary.candidateStorageBytes === 'number'
        ? Math.max(0, summary.candidateStorageBytes)
        : results === 0 ? 0 : null)
      : null;
    const paused = record.methodHold?.kind === 'storage-full' ? 'storage-full' : null;
    const browserFull = paused !== null && record.methodHold?.heldByOtherJobs === null;
    const ended = !record.lease && (record.status === 'interrupted' || record.status === 'failed'
      || record.status === 'cancelled' || record.status === 'succeeded');
    out.push({ id: record.id, projectId: plan.target.projectId, bytes, results, paused, browserFull, ended });
  }
  return out;
}

/**
 * Pure room calculation across all Look runs on this device.
 *
 * Older jobs without a recorded byte count are treated as unknown rather than zero, so no
 * "about N more results" estimate is fabricated from incomplete totals.
 */
export function roomFor({ jobs, projectId, runJobId }: RoomForInput): RoomState {
  let totalKnownBytes = 0;
  let thisProjectBytes = 0;
  let thisProjectUnknown = false;
  let otherProjectUnknown = false;
  let waiting = 0;
  const otherTotals = new Map<string, number>();
  let run: RoomJob | null = null;

  for (const entry of jobs) {
    const knownBytes = entry.bytes !== null && Number.isFinite(entry.bytes) ? Math.max(0, entry.bytes) : null;
    if (entry.projectId === projectId) {
      waiting += Math.max(0, Math.floor(entry.results));
      if (knownBytes === null) thisProjectUnknown = true;
      else thisProjectBytes += knownBytes;
      if (runJobId !== null && entry.id === runJobId) run = entry;
    } else {
      if (knownBytes === null) otherProjectUnknown = true;
      else if (knownBytes > 0) otherTotals.set(entry.projectId, (otherTotals.get(entry.projectId) ?? 0) + knownBytes);
    }
    if (knownBytes !== null) totalKnownBytes += knownBytes;
  }

  const leftBytes = Math.max(0, ROOM_LIMIT_BYTES - totalKnownBytes);
  const full = run?.paused === 'storage-full';
  // A run that never recorded its bytes may hold some, so it keeps the way to Review.
  const canClear = jobs.some(entry => entry.projectId === projectId && entry.ended && entry.bytes !== 0);
  const needsComputerRoom = full && run?.browserFull === true && !canClear;
  const hasUnknownBytes = thisProjectUnknown || otherProjectUnknown;

  let fits: number | null = null;
  if (
    run
    && !hasUnknownBytes
    && run.bytes !== null
    && Number.isFinite(run.bytes)
    && run.bytes > 0
    && run.results >= ROOM_MIN_RESULTS_FOR_ESTIMATE
  ) {
    const averageBytes = run.bytes / run.results;
    fits = Math.max(0, Math.floor(leftBytes / averageBytes));
  }

  const showFits = fits !== null && fits < ROOM_SHOW_FITS_UNDER && !full;

  let othersBytes = 0;
  const rankedOthers: RoomOtherProject[] = [];
  for (const [otherProjectId, bytes] of otherTotals) {
    othersBytes += bytes;
    rankedOthers.push({ projectId: otherProjectId, bytes });
  }
  rankedOthers.sort((left, right) => right.bytes - left.bytes || left.projectId.localeCompare(right.projectId));

  // Name other projects only when their known total exceeds this project's and both sides are known.
  const others = !hasUnknownBytes && othersBytes > thisProjectBytes ? rankedOthers : [];

  return { leftBytes, fits, showFits, full, needsComputerRoom, waiting, others, othersBytes };
}
