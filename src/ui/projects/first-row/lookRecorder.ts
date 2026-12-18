import type { Sha256Hex } from '@/lib/automation/core/digest';
import type { LookCounterKeyV1, NewRecordEvent } from '@/lib/automation/project/record/recordEvents';
import type { ProjectKeyV1 } from '@/lib/automation/project/record/recordPrimitives';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import type { WalkStop } from './walkOrder';

/** What a look row is made from. Each port answers for one result of the run on screen. */
export interface LookRecorderPorts {
  /** Resolves false on failure; never throws. */
  readonly append: (event: NewRecordEvent) => Promise<boolean>;
  readonly counterOf: (ordinal: number) => Promise<LookCounterKeyV1 | null>;
  /** From the run's evidence rows, full-size row first. */
  readonly outputDigestOf: (ordinal: number) => Sha256Hex | null;
}

export type LookRecordOutcome = 'written' | 'too-short' | 'no-basis' | 'failed';

/** The record's own ceiling on `shownMs` (one day); a longer look is still one look. */
const MAX_SHOWN_MS = 86_400_000;

/**
 * Writes one `result-looked` row for a look the person gave, or nothing. Never throws, so the walk can fire it and
 * move on: a failed write never undoes Keep or Not This One.
 */
export async function recordLook(ports: LookRecorderPorts, look: {
  readonly project: ProjectKeyV1;
  readonly jobId: string;
  readonly stop: WalkStop;
  readonly shownMs: number;
  readonly verdict: 'ok' | 'changed';
  readonly policyDigest: Sha256Hex | null;
}): Promise<LookRecordOutcome> {
  try {
    const [{ MIN_COUNTED_LOOK_MS }, { lookResultId }] = await Promise.all([
      import('@/lib/automation/project/record/recordEvents'), import('@/lib/automation/project/record/lookEvidenceAdapter'),
    ]);
    if (!(look.shownMs >= MIN_COUNTED_LOOK_MS)) return 'too-short';
    const { ordinal } = look.stop;
    const outputDigest = ports.outputDigestOf(ordinal);
    const counter = outputDigest === null ? null : await ports.counterOf(ordinal);
    if (outputDigest === null || counter === null) return 'no-basis';
    const written = await ports.append({
      projectId: look.project.projectId, projectCreatedAt: look.project.projectCreatedAt, actor: 'person',
      refId: look.stop.documentRefId, jobId: look.jobId, type: 'result-looked',
      resultId: lookResultId(look.jobId, ordinal), outputDigest, counter, backdrop: null, sampled: look.stop.sampled,
      view: 'full-size', shownMs: Math.min(Math.round(look.shownMs), MAX_SHOWN_MS), verdict: look.verdict, changedWhy: null,
      shownReasons: look.stop.shownReasons, policyDigest: look.policyDigest,
    });
    return written ? 'written' : 'failed';
  } catch {
    return 'failed';
  }
}

/** The row a result's look stands on: its newest full-size row, else its newest row. */
function evidenceRowOf(evidence: readonly ResultEvidenceV1[], jobId: string, ordinal: number): ResultEvidenceV1 | null {
  let best: ResultEvidenceV1 | null = null;
  for (const row of evidence) {
    if (row.jobId !== jobId || row.ordinal !== ordinal || row.outputDigest === null) continue;
    if (!best || (row.stage !== best.stage ? row.stage === 'full-size' : row.writtenAt >= best.writtenAt)) best = row;
  }
  return best;
}

/** The page's ports over the shared project record, reached through `import()`. */
export function projectLookRecorderPorts(evidence: readonly ResultEvidenceV1[], jobId: string): LookRecorderPorts {
  const records = Promise.all([
    import('@/lib/automation/project/record/projectRecordHandle'), import('@/lib/automation/project/record/lookCounter'),
  ]).then(([{ projectRecord }, { lookCounterOf }]) => ({ db: projectRecord(), lookCounterOf }));
  // One binding read per walk. An unreadable binding leaves the fix set unknown, so no look is counted under a guess.
  let binding: Promise<{ readonly row: { readonly fixSetDigest: Sha256Hex } | null; readonly unreadable: boolean }> | null = null;
  return {
    append: async event => {
      try { return (await (await records).db.appendEvent(event)).ok; } catch { return false; }
    },
    counterOf: async ordinal => {
      const row = evidenceRowOf(evidence, jobId, ordinal);
      if (!row) return null;
      try {
        const { db, lookCounterOf } = await records;
        binding ??= db.readRunBinding(jobId);
        const read = await binding;
        return read.unreadable ? null : await lookCounterOf(row, read.row);
      } catch { return null; }
    },
    outputDigestOf: ordinal => evidenceRowOf(evidence, jobId, ordinal)?.outputDigest ?? null,
  };
}
