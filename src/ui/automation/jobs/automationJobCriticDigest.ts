/**
 * CR8 — the unsure-first projection over one job's critic receipts.
 *
 * ## Why this exists
 *
 * A batch of 500 targets cannot be reviewed target by target, and a summary
 * that leads with findings buries the more important fact: which targets were
 * not fully measured at all. Uncertainty therefore wins its own category and
 * sorts first, ahead of every finding.
 *
 * ## Boundaries
 *
 * Pure and UI-neutral: no store, no clock, no React, no IndexedDB. It sorts a
 * COPY and never the ledger — item order in Jobs is ordinal and durable, and
 * a presentation ranking must not be mistaken for it. It carries no authority:
 * nothing here can settle, retry, keep, put back, reorder a ledger, or set
 * `automationJobNeedsAttention`.
 *
 * ## Why raw deltas are not a universal score
 *
 * `deltaBp` reuses one field across six incompatible dimensions — clipping
 * share, gray-world ratio movement, ΔE00, zone-spread loss, gamut share, and
 * histogram occupancy. Sorting them against each other would make a 1,001 bp
 * contrast loss outrank 999 bp of newly clipped highlights for no reason. So
 * ranking is by class first (uncertainty, then clipping), and only then by a
 * threshold-normalised excess computed from thresholds a caller supplies.
 * With no threshold map the remaining findings keep their ordinal order,
 * which is honest, rather than being ranked by an incomparable number.
 */

import {
  AUTOMATION_JOB_CRITIC_IDS,
  type AutomationJobCriticId,
  type AutomationJobItem,
} from '@/lib/automation/project/jobs/types';

export const AUTOMATION_JOB_CRITIC_DIGEST_VERSION = 'automation-job-critic-digest-v1' as const;

/** The visible pile is bounded; the remainder is counted, never dropped silently. */
export const AUTOMATION_JOB_CRITIC_DIGEST_MAX_ROWS = 8;

const CLIPPING_CRITIC_IDS: ReadonlySet<AutomationJobCriticId> = new Set([
  'highlight-clipping-introduced',
  'shadow-clipping-introduced',
]);

const CRITIC_ORDINALS: ReadonlyMap<string, number> = new Map(
  AUTOMATION_JOB_CRITIC_IDS.map((id, index) => [id, index] as const),
);

/** Copy owned here so tests import the constant instead of quoting a sentence. */
export const AUTOMATION_JOB_CRITIC_DIGEST_COPY = Object.freeze({
  authority: 'Advisory only. These checks never kept or put back a target.',
  legacyRow: 'Pixel-check summary: this target was not measured by this version.',
  overflow: (hidden: number): string =>
    `${hidden} more reviewed targets are not shown.`,
  corruption: (corrupt: number): string =>
    `${corrupt} target ${corrupt === 1 ? 'record' : 'records'} could not be read; this batch is not described as clear.`,
});

export type AutomationJobCriticDigestCategoryV1 =
  | 'not-fully-measured'
  | 'with-findings'
  | 'no-findings';

export interface AutomationJobCriticDigestRowV1 {
  readonly ordinal: number;
  readonly category: Exclude<AutomationJobCriticDigestCategoryV1, 'no-findings'>;
  /** Critic ids that reported a movement, in canonical order. */
  readonly findings: readonly AutomationJobCriticId[];
  /** Critic ids whose evidence was absent, in canonical order. */
  readonly notMeasured: readonly AutomationJobCriticId[];
  /** A target settled by a build that wrote no receipt at all. */
  readonly legacy: boolean;
}

export interface AutomationJobCriticDigestV1 {
  readonly version: typeof AUTOMATION_JOB_CRITIC_DIGEST_VERSION;
  /** Succeeded targets only. Skipped targets stay skipped and are not counted. */
  readonly processed: number;
  readonly notFullyMeasured: number;
  readonly withFindings: number;
  readonly noFindings: number;
  readonly rows: readonly AutomationJobCriticDigestRowV1[];
  readonly hiddenRows: number;
  readonly corruptRecords: number;
  /** True only when every processed target completed every check with nothing to report. */
  readonly clear: boolean;
  readonly summary: string;
}

export interface AutomationJobCriticDigestInputV1 {
  readonly items: readonly AutomationJobItem[];
  /** Ledger rows the exact decoder rejected. They prevent a clear claim. */
  readonly corruptRecords?: number;
  /** A running job says "so far"; a settled one states the batch. */
  readonly terminal: boolean;
  /**
   * Trigger thresholds in basis points, per critic id, for ranking findings
   * inside the "other findings" band. Supplied by a caller that holds the
   * dynamically loaded evaluator; absent, the band keeps ordinal order rather
   * than sorting incomparable raw magnitudes against each other.
   */
  readonly thresholdBpByCriticId?: Readonly<Partial<Record<AutomationJobCriticId, number>>>;
}

function canonical(ids: readonly AutomationJobCriticId[]): AutomationJobCriticId[] {
  return [...ids].sort((left, right) => (CRITIC_ORDINALS.get(left) ?? 0) - (CRITIC_ORDINALS.get(right) ?? 0));
}

/**
 * Threshold-normalised excess for one finding, in basis points of its own
 * trigger. It is a ranking key only: it never becomes copy, and it is never
 * compared against a raw `deltaBp`.
 */
function salienceBp(
  deltaBp: number,
  thresholdBp: number | undefined,
): number {
  if (thresholdBp === undefined || !Number.isFinite(thresholdBp) || thresholdBp <= 0) return 0;
  const excess = Math.max(0, deltaBp - thresholdBp);
  return Math.min(10_000, Math.max(0, Math.round((10_000 * excess) / thresholdBp)));
}

function summaryText(
  terminal: boolean,
  processed: number,
  notFullyMeasured: number,
  withFindings: number,
  noFindings: number,
  clear: boolean,
): string {
  if (clear) {
    return `Pixel-check summary: all ${processed} processed ${processed === 1 ? 'target' : 'targets'} completed the eight local checks · none of those checks reported a finding.`;
  }
  const lead = terminal ? 'Pixel-check summary' : 'Pixel-check summary so far';
  return `${lead}: ${notFullyMeasured} of ${processed} processed ${processed === 1 ? 'target' : 'targets'} lacked one or more checks · ${withFindings} had measured findings · ${noFindings} had none of these measured findings.`;
}

/**
 * Projects one job's ledger into the digest, or `null` when no target has
 * succeeded yet (there is nothing truthful to summarise).
 *
 * Categories are mutually exclusive and sum to `processed`: uncertainty wins
 * over findings, because "we did not measure this" is the stronger statement.
 */
export function automationJobCriticDigestV1(
  input: AutomationJobCriticDigestInputV1,
): AutomationJobCriticDigestV1 | null {
  const succeeded = input.items.filter((item) => item.status === 'succeeded');
  if (succeeded.length === 0) return null;

  const corruptRecords = Math.max(0, Math.trunc(input.corruptRecords ?? 0));
  let notFullyMeasured = 0;
  let withFindings = 0;
  let noFindings = 0;
  const candidates: Array<{ row: AutomationJobCriticDigestRowV1; maxSalienceBp: number; clipping: boolean }> = [];

  for (const item of succeeded) {
    const receipt = item.criticReceipt;
    const legacy = receipt === undefined;
    const findings = legacy ? [] : canonical(receipt.deltas.map((delta) => delta.criticId));
    const notMeasured = legacy ? [] : canonical([...receipt.notMeasured]);

    if (legacy || notMeasured.length > 0) {
      notFullyMeasured += 1;
      candidates.push({
        row: { ordinal: item.ordinal, category: 'not-fully-measured', findings, notMeasured, legacy },
        maxSalienceBp: 0,
        clipping: false,
      });
      continue;
    }
    if (findings.length === 0) {
      noFindings += 1;
      continue;
    }
    withFindings += 1;
    const deltas = receipt.deltas;
    candidates.push({
      row: { ordinal: item.ordinal, category: 'with-findings', findings, notMeasured, legacy: false },
      maxSalienceBp: deltas.reduce(
        (highest, delta) => Math.max(highest, salienceBp(delta.deltaBp, input.thresholdBpByCriticId?.[delta.criticId])),
        0,
      ),
      clipping: findings.some((id) => CLIPPING_CRITIC_IDS.has(id)),
    });
  }

  const band = (candidate: (typeof candidates)[number]): number => {
    if (candidate.row.category === 'not-fully-measured') return 0;
    return candidate.clipping ? 1 : 2;
  };
  // A COPY is ranked. The ledger's ordinal order is durable and untouched.
  const ranked = [...candidates].sort((left, right) =>
    band(left) - band(right)
    || right.maxSalienceBp - left.maxSalienceBp
    || left.row.ordinal - right.row.ordinal,
  );

  const rows = ranked.slice(0, AUTOMATION_JOB_CRITIC_DIGEST_MAX_ROWS).map((candidate) => candidate.row);
  const processed = succeeded.length;
  const clear = corruptRecords === 0 && notFullyMeasured === 0 && withFindings === 0 && processed > 0;

  return Object.freeze({
    version: AUTOMATION_JOB_CRITIC_DIGEST_VERSION,
    processed,
    notFullyMeasured,
    withFindings,
    noFindings,
    rows: Object.freeze(rows),
    hiddenRows: Math.max(0, ranked.length - rows.length),
    corruptRecords,
    clear,
    summary: summaryText(input.terminal, processed, notFullyMeasured, withFindings, noFindings, clear),
  });
}

/**
 * The one aggregate sentence appended to a job's existing terminal status
 * narration. Never per target: eight spoken rows would drown the channel.
 */
export function automationJobCriticNarrationV1(
  digest: AutomationJobCriticDigestV1 | null,
): string | null {
  return digest ? digest.summary : null;
}
