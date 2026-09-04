import { ChevronRight } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  automationJobsDatabase,
  type AutomationJobRecord,
} from '@/lib/automation/project/jobs/index';

import {
  AUTOMATION_JOB_CRITIC_DIGEST_COPY,
  automationJobCriticDigestV1,
  type AutomationJobCriticDigestRowV1,
  type AutomationJobCriticDigestV1,
} from './automationJobCriticDigest';

/**
 * CR8 — the optional per-job pixel-check disclosure.
 *
 * ## Why the ledger is read here and nowhere else
 *
 * Jobs may retain hundreds of records with up to 10,000 targets each. Reading
 * every ledger at Hub hydration to decide whether a summary exists would turn
 * opening the app into a full scan of local storage. This component therefore
 * reads exactly one named job's items, only when a person opens the
 * disclosure, and caches that read by `{jobId, updatedAt}` so a re-open is
 * free and a job that has moved on is re-read.
 *
 * ## Boundaries
 *
 * Read-only presentation. It cannot settle, retry, keep, put back, reorder the
 * ledger, or set `automationJobNeedsAttention`; it renders numbers the durable
 * receipt already contains, beside a standing advisory sentence.
 */

export interface AutomationJobCriticDisclosureProps {
  readonly job: Pick<AutomationJobRecord, 'id' | 'status' | 'updatedAt' | 'plan' | 'batchSummary'>;
  /** Test seam. Production reads the shared local Jobs database. */
  readonly listItems?: typeof automationJobsDatabase.listItems;
  /** Emitted once per loaded digest that is not clear. Session-only. */
  readonly onDigestLoaded?: (digest: AutomationJobCriticDigestV1) => void;
}

type LoadState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'loading' }
  | { readonly kind: 'ready'; readonly digest: AutomationJobCriticDigestV1 | null }
  | { readonly kind: 'failed' };

const TERMINAL_STATUSES = new Set(['succeeded', 'failed', 'cancelled']);

export const AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY = Object.freeze({
  summaryLabel: 'Pixel checks',
  loading: 'Reading the local target ledger…',
  failed: 'Could not read the local target ledger. Retry after refreshing Jobs.',
  empty: 'No processed target in this job has been measured yet.',
  rowsLabel: 'Targets that were not fully measured, or that had findings',
  targetLabel: (ordinal: number): string => `Target ${ordinal + 1}`,
});

/** The cache key: a job that has been written to since the read is re-read. */
export function automationJobCriticDigestCacheKey(
  job: Pick<AutomationJobRecord, 'id' | 'updatedAt'>,
): string {
  return `${job.id}:${String(job.updatedAt)}`;
}

/** Row copy. Ids are listed, never described in prose this lane does not own. */
export function automationJobCriticRowSummary(row: AutomationJobCriticDigestRowV1): string {
  if (row.legacy) return AUTOMATION_JOB_CRITIC_DIGEST_COPY.legacyRow;
  const parts: string[] = [];
  if (row.notMeasured.length > 0) {
    parts.push(`${row.notMeasured.length} of 8 checks not measured: ${row.notMeasured.join(', ')}`);
  }
  if (row.findings.length > 0) {
    parts.push(`${row.findings.length} measured ${row.findings.length === 1 ? 'finding' : 'findings'}: ${row.findings.join(', ')}`);
  }
  return parts.join(' · ');
}

export default function AutomationJobCriticDisclosure({
  job,
  listItems,
  onDigestLoaded,
}: AutomationJobCriticDisclosureProps) {
  const [state, setState] = useState<LoadState>({ kind: 'idle' });
  const [open, setOpen] = useState(false);
  const loadedKeyRef = useRef<string | null>(null);
  const notifiedKeyRef = useRef<string | null>(null);
  const cacheKey = automationJobCriticDigestCacheKey(job);
  const terminal = TERMINAL_STATUSES.has(job.status);

  const read = useCallback(async (): Promise<void> => {
    const key = cacheKey;
    loadedKeyRef.current = key;
    setState({ kind: 'loading' });
    try {
      const result = await (listItems ?? automationJobsDatabase.listItems.bind(automationJobsDatabase))(job.id);
      const digest = automationJobCriticDigestV1({
        items: result.items,
        corruptRecords: result.corruptCount,
        terminal,
      });
      setState({ kind: 'ready', digest });
      if (digest && !digest.clear && notifiedKeyRef.current !== key) {
        notifiedKeyRef.current = key;
        onDigestLoaded?.(digest);
      }
    } catch {
      loadedKeyRef.current = null;
      setState({ kind: 'failed' });
    }
  }, [cacheKey, job.id, listItems, onDigestLoaded, terminal]);

  useEffect(() => {
    // Invalidate on either half of the cache key: a job written to since the
    // read is re-read while the disclosure is open, and otherwise on re-open.
    if (open && loadedKeyRef.current !== cacheKey) void read();
  }, [cacheKey, open, read]);

  // No processed target means there is nothing measured to disclose, and the
  // card already knows that from its durable summary — so no ledger is read
  // to discover it.
  if (job.plan.kind !== 'project-batch-v1' || (job.batchSummary?.processed ?? 0) === 0) return null;

  const digest = state.kind === 'ready' ? state.digest : null;

  return (
    <details
      className="group mt-3 rounded border border-border bg-input px-3 py-2 text-[11px] text-secondary"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
      }}
    >
      <summary className="focus-ring flex min-h-11 w-full list-none cursor-pointer items-center gap-1.5 rounded py-1 text-primary hover:bg-hover">
        <ChevronRight
          aria-hidden="true"
          className="h-3.5 w-3.5 shrink-0 transition-transform duration-150 group-open:rotate-90"
        />
        {AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.summaryLabel}
      </summary>
      {state.kind === 'loading' ? (
        <p className="mt-1 leading-4 text-secondary">{AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.loading}</p>
      ) : null}
      {state.kind === 'failed' ? (
        <p className="mt-1 leading-4 text-secondary">{AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.failed}</p>
      ) : null}
      {state.kind === 'ready' && !digest ? (
        <p className="mt-1 leading-4 text-secondary">{AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.empty}</p>
      ) : null}
      {digest ? (
        <>
          <p className="mt-1 leading-4 text-primary">{digest.summary}</p>
          <p className="mt-1 leading-4 text-secondary">{AUTOMATION_JOB_CRITIC_DIGEST_COPY.authority}</p>
          {digest.corruptRecords > 0 ? (
            <p className="mt-1 leading-4 text-secondary">
              {AUTOMATION_JOB_CRITIC_DIGEST_COPY.corruption(digest.corruptRecords)}
            </p>
          ) : null}
          {digest.rows.length > 0 ? (
            <ul
              aria-label={AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.rowsLabel}
              className="mt-2 divide-y divide-border rounded border border-border bg-panel"
            >
              {digest.rows.map((row) => (
                <li className="px-3 py-2" key={row.ordinal}>
                  <p className="text-[12px] text-primary">
                    {AUTOMATION_JOB_CRITIC_DISCLOSURE_COPY.targetLabel(row.ordinal)}
                  </p>
                  <p className="mt-0.5 break-words text-[11px] leading-4 text-secondary">
                    {automationJobCriticRowSummary(row)}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
          {digest.hiddenRows > 0 ? (
            <p className="mt-2 leading-4 text-muted">
              {AUTOMATION_JOB_CRITIC_DIGEST_COPY.overflow(digest.hiddenRows)}
            </p>
          ) : null}
        </>
      ) : null}
    </details>
  );
}

/**
 * Notes one available pixel-check summary in the SESSION Review inbox slice.
 *
 * Dynamically imported so the Review-inbox channel never becomes a static
 * dependency of the Jobs first-use surface, and a no-op for a clear digest:
 * "every check ran and found nothing" is not something to notify anyone about.
 */
function noteCriticNotification(
  jobId: string,
  jobName: string,
  updatedAt: number,
  digest: AutomationJobCriticDigestV1,
): void {
  if (digest.clear) return;
  void import('@/lib/automation/agent/review/agentReviewInboxChannel')
    .then((module) => module.noteAutomationJobCriticNotificationV1({ jobId, jobName, updatedAt }))
    .catch(() => undefined);
}

/** The disclosure's own explicit-load notification, for the Jobs card to pass down. */
export function automationJobCriticDigestLoadedNotifier(
  job: Pick<AutomationJobRecord, 'id' | 'updatedAt'>,
  jobName: string,
): (digest: AutomationJobCriticDigestV1) => void {
  return (digest) => noteCriticNotification(job.id, jobName, job.updatedAt, digest);
}

/**
 * CR8 — the one aggregate sentence a job's terminal narration may carry.
 *
 * The ledger is read exactly once, on the transition into a terminal status
 * observed while this card is mounted — the "live job emits its terminal
 * critic event" case. A job that was already settled when Jobs opened reads
 * nothing: its summary is one disclosure click away, and speaking it on mount
 * would announce history.
 */
export function useAutomationJobTerminalCriticSummary(
  job: Pick<AutomationJobRecord, 'id' | 'status' | 'updatedAt' | 'plan'>,
  jobName: string,
  listItems?: typeof automationJobsDatabase.listItems,
): string | null {
  const [summary, setSummary] = useState<string | null>(null);
  const previousStatusRef = useRef<string | null>(null);
  const projectBatch = job.plan.kind === 'project-batch-v1';
  const { id: jobId, status, updatedAt } = job;

  useEffect(() => {
    const previous = previousStatusRef.current;
    previousStatusRef.current = status;
    if (!projectBatch || previous === null || previous === status) return;
    if (!TERMINAL_STATUSES.has(status) || TERMINAL_STATUSES.has(previous)) return;
    let active = true;
    void (async () => {
      try {
        const result = await (listItems ?? automationJobsDatabase.listItems.bind(automationJobsDatabase))(jobId);
        if (!active) return;
        const digest = automationJobCriticDigestV1({
          items: result.items,
          corruptRecords: result.corruptCount,
          terminal: true,
        });
        if (!digest) return;
        setSummary(digest.summary);
        noteCriticNotification(jobId, jobName, updatedAt, digest);
      } catch {
        // Advisory: an unreadable ledger simply adds no sentence.
      }
    })();
    return () => { active = false; };
  }, [jobId, jobName, listItems, projectBatch, status, updatedAt]);

  return summary;
}
