import {
  FAILURE_BRIEF_AVOID,
  FAILURE_BRIEF_CODES,
  FAILURE_BRIEF_MAX_COUNT,
  FAILURE_BRIEF_MAX_ENTRIES,
  FAILURE_BRIEF_SOURCES,
  type FailureBriefCode,
  type FailureBriefEntry,
  type FailureBriefSource,
} from './layerProgramContract';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import type { Attempt, Doubt } from './layerProgramTypes';
import { isLocalProductRemovalRefusal } from './removalProductCover';
import {
  DONOR_NO_VERIFIED_PATCH,
  DONOR_PHASE_UNVERIFIED,
  LAMA_EMPTY_TARGET_MASK,
  LAMA_UNCHANGED_TARGET,
  MARK_REMOVAL_CROSSES_SURFACE,
  MARK_REMOVAL_NEEDS_OPAQUE_REGION,
  MARK_REMOVAL_NO_MARK_FOUND,
  MARK_REMOVAL_NO_SUPPORTED_REMOVAL,
  MARK_REMOVAL_PATCH_SYNTHESIS_BESIDE_LAMA,
  MARK_REMOVAL_REPEATING_PATTERN,
  MARK_REMOVAL_TOO_LITTLE_CONTEXT,
} from './sources/workerRefusalReasons';
import type { RegionalRepairTraceEvent } from './types';

/**
 * Within-task failure brief for repair turns: a pure reducer from the host's own attempt, regional-trace and review
 * finding records to at most three `{ source, code, count, avoid }` entries. Every field comes from a closed table
 * below; no reason text, finding note or photo content is ever copied into the output. A reason string the table
 * does not know yields no entry rather than a guess. The wire vocabulary (codes, sources, avoid lines, limits) lives in
 * layerProgramContract.ts, which parses `repair.failureBrief`, and is re-exported here.
 */
export {
  FAILURE_BRIEF_AVOID,
  FAILURE_BRIEF_CODES,
  FAILURE_BRIEF_MAX_COUNT,
  FAILURE_BRIEF_MAX_ENTRIES,
  FAILURE_BRIEF_SOURCES,
  type FailureBriefCode,
  type FailureBriefEntry,
  type FailureBriefSource,
};

/** Only the finding fields the reducer reads; `note` is deliberately absent. */
export type FailureBriefFinding = Pick<Doubt, 'from' | 'primitive' | 'about'>;
export type FailureBriefTraceEvent = Pick<RegionalRepairTraceEvent, 'admitted' | 'gate'>;

/** About 140 tokens at four characters per token. */
export const FAILURE_BRIEF_MAX_CHARS = 560;

/**
 * Exact host reason strings (attempt `reason`) and their codes. Strings that live in a shared constant are imported
 * from it (`sources/workerRefusalReasons.ts`, `layerProgramCopy.ts`); the rest exist only inline at one throw or
 * rollback site, and `failureBrief.test.ts` reads each named file as text and fails when the literal is gone.
 */
export const FAILURE_BRIEF_SHARED_REASONS: ReadonlyMap<string, FailureBriefCode> = new Map<string, FailureBriefCode>([
  // Worker measured mark removal (measuredMarkRemoval.py) when removalMethod is 0, and its executor refusals.
  [MARK_REMOVAL_NO_SUPPORTED_REMOVAL, 'no-supported-removal'],
  [MARK_REMOVAL_CROSSES_SURFACE, 'no-supported-removal'],
  [MARK_REMOVAL_TOO_LITTLE_CONTEXT, 'no-supported-removal'],
  [MARK_REMOVAL_NEEDS_OPAQUE_REGION, 'no-supported-removal'],
  [MARK_REMOVAL_REPEATING_PATTERN, 'repeating-pattern'],
  [MARK_REMOVAL_NO_MARK_FOUND, 'matte-missed-target'],
  [MARK_REMOVAL_PATCH_SYNTHESIS_BESIDE_LAMA, 'blocky-texture'],
  // Worker donor inpaint (donorInpaint.py, layerSourceProtocol.ts).
  [DONOR_NO_VERIFIED_PATCH, 'no-same-photo-donor'],
  [DONOR_PHASE_UNVERIFIED, 'no-same-photo-donor'],
  // Worker LaMa (layerSourceExecutor.ts).
  [LAMA_EMPTY_TARGET_MASK, 'matte-missed-target'],
  [LAMA_UNCHANGED_TARGET, 'no-improvement'],
  // Host copy (layerProgramCopy.ts).
  [COPY.markRemovalRepairRegressed, 'contour-retained'],
  [COPY.unresolvedRemovalDefect, 'contour-retained'],
  [COPY.localPersonRemovalRefused, 'person-protected'],
]);

/** Reason literals with no shared constant, keyed by the one file that emits each (pinned by the test). */
export const FAILURE_BRIEF_INLINE_REASONS: Readonly<Record<string, readonly (readonly [string, FailureBriefCode])[]>> = Object.freeze({
  'src/lib/automation/generalImage/sources/opSource.ts': [
    ['Paired local worker mark-removal solver is unavailable for textured regions.', 'no-supported-removal'],
    ['The mark box does not overlap its target.', 'matte-missed-target'],
  ],
  'src/lib/automation/generalImage/sources/compete.ts': [['The mark has no writable pixels.', 'matte-missed-target']],
  'src/lib/automation/generalImage/sources/seamContinuation.ts': [
    ['A seam needs compatible visible edges on both sides of the mark.', 'seam-step'],
  ],
  'src/lib/automation/generalImage/sources/fillSource.ts': [
    ['Surround-matched fill requires unmasked pixels around the target.', 'tonal-ring'],
  ],
  'src/lib/automation/generalImage/sources/layerSourceComposite.ts': [
    ['The paid patch no longer has the grounded write footprint.', 'outside-matte-drift'],
    ['The paid patch has no permitted pixels.', 'outside-matte-drift'],
  ],
  'src/automationRuntime/generalImage/generalImageProgramTask.ts': [
    ['The layer has no permitted pixels.', 'outside-matte-drift'],
    ['There is too little time left to check this paid patch.', 'paid-unavailable'],
  ],
  'src/automationRuntime/generalImage/layerProgramFlow.ts': [
    ['The paid patch no longer has a confirmed target.', 'matte-missed-target'],
    ['The named repair could not be grounded.', 'matte-missed-target'],
    ['Touch-up mark-stroke query found no high-contrast foreground on the soft seam.', 'matte-missed-target'],
    ['The generative repair could not be limited to the removal matte.', 'outside-matte-drift'],
    ['The repair painted a flatter fill than the draft it replaced.', 'blocky-texture'],
    ['The repair did not improve the reviewed draft.', 'no-improvement'],
    ['The repair leaves the same pixels at full size.', 'no-improvement'],
    ['The proposed repair has already been tried for this finding.', 'no-improvement'],
    ['The paid patch did not improve the checked removal.', 'no-improvement'],
    ['The paid image came back with the object still in place.', 'no-improvement'],
    ['Paid image service is unavailable or outside consent/allowance.', 'paid-unavailable'],
  ],
});

const EXACT_REASONS: ReadonlyMap<string, FailureBriefCode> = new Map<string, FailureBriefCode>([
  ...FAILURE_BRIEF_SHARED_REASONS,
  ...Object.values(FAILURE_BRIEF_INLINE_REASONS).flat(),
]);

/**
 * Review-finding kind (never its note) to code. Measured doubts restate attempts and are skipped. A `surface` finding
 * names no cause (blur, haze, glare and a flat fill all read as surface), so it maps to the neutral `surface-off`.
 */
function findingCode(finding: FailureBriefFinding): FailureBriefCode | null {
  if (finding.from !== 'review') return null;
  switch (finding.primitive) {
    case 'edit-effect': return finding.about === 'where' ? 'matte-missed-target' : finding.about === 'what' ? 'contour-retained' : null;
    case 'surface': return 'surface-off';
    case 'seam': return 'seam-step';
    case 'protected-detail': return 'hardware-inventory-changed';
    default: return null;
  }
}

function traceCode(event: FailureBriefTraceEvent): FailureBriefCode | null {
  if (event.admitted) return null;
  switch (event.gate) {
    case 'spent':
    case 'capacity': return 'paid-cap-reached';
    case 'consent':
    case 'service': return 'paid-unavailable';
    case 'people': return 'person-protected';
    default: return null;
  }
}

/** Maps one host reason string to a code; null for anything the table does not know. */
export function classifyFailureReason(reason: string | undefined): FailureBriefCode | null {
  if (reason === undefined) return null;
  // The product-cover refusal appends the measured share after its fixed copy; the fix is a tighter matte.
  if (isLocalProductRemovalRefusal(reason)) return 'outside-matte-drift';
  return EXACT_REASONS.get(reason) ?? null;
}

/** Maps a recorded source kind (`source:inpaint:donor`, `inpaint:lama`, `host:repair`, ...) to its closed family. */
export function classifyFailureSource(sourceKind: string): FailureBriefSource | null {
  const kind = sourceKind.startsWith('source:') ? sourceKind.slice('source:'.length) : sourceKind;
  if (kind === 'op:remove-mark' || kind === 'inpaint:donor' || kind === 'inpaint:lama' || kind === 'fill:match-ring'
    || kind === 'generative') return kind;
  const family = /^(fill|inpaint|op|asset|reframe|host|model|query|worker)(?::|$)/u.exec(kind)?.[1];
  return (family as FailureBriefSource | undefined) ?? null;
}

function attemptEntry(attempt: Attempt): readonly [FailureBriefSource, FailureBriefCode] | null {
  if (attempt.outcome === 'applied') return null;
  const source = classifyFailureSource(attempt.sourceKind);
  if (!source) return null;
  // A superseded paid draft means the task's one regional paid call already ran and lost to local.
  if (attempt.outcome === 'superseded' && source === 'generative') return [source, 'paid-cap-reached'];
  const code = classifyFailureReason(attempt.reason);
  return code ? [source, code] : null;
}

/**
 * Reduces the task's failure records to at most three entries grouped by (source, code), ordered by count, then code
 * priority, then source. The result depends only on the multiset of inputs, never on their order.
 */
export function buildFailureBrief(
  attempts: readonly Attempt[],
  trace: readonly FailureBriefTraceEvent[],
  findings: readonly FailureBriefFinding[],
): readonly FailureBriefEntry[] {
  const counts = new Map<string, { source: FailureBriefSource; code: FailureBriefCode; count: number }>();
  const add = (source: FailureBriefSource, code: FailureBriefCode) => {
    const key = `${source}\u0000${code}`;
    const entry = counts.get(key);
    if (entry) entry.count += 1;
    else counts.set(key, { source, code, count: 1 });
  };
  for (const attempt of attempts) {
    const hit = attemptEntry(attempt);
    if (hit) add(hit[0], hit[1]);
  }
  for (const event of trace) {
    const code = traceCode(event);
    if (code) add('generative', code);
  }
  for (const finding of findings) {
    const code = findingCode(finding);
    if (code) add('review', code);
  }
  return Object.freeze([...counts.values()]
    .sort((a, b) => b.count - a.count
      || FAILURE_BRIEF_CODES.indexOf(a.code) - FAILURE_BRIEF_CODES.indexOf(b.code)
      || FAILURE_BRIEF_SOURCES.indexOf(a.source) - FAILURE_BRIEF_SOURCES.indexOf(b.source))
    .slice(0, FAILURE_BRIEF_MAX_ENTRIES)
    .map(({ source, code, count }) => Object.freeze({
      source, code, count: Math.min(count, FAILURE_BRIEF_MAX_COUNT), avoid: FAILURE_BRIEF_AVOID[code],
    })));
}

/**
 * The brief a repair turn carries: empty until an attempt or a refused paid gate maps to a code, so a first repair
 * turn, whose open findings only restate `repair.doubt`, is unchanged. `review` entries alone never switch it on (a
 * non-applied attempt whose reason the table does not know counts as nothing). The caller scopes the inputs to the
 * layers the turn repairs and drops paid gates when the turn offers no generative source (layerProgramFlow.ts).
 */
export function buildRepairFailureBrief(
  attempts: readonly Attempt[],
  trace: readonly FailureBriefTraceEvent[],
  findings: readonly FailureBriefFinding[],
): readonly FailureBriefEntry[] {
  const failed = attempts.some(entry => attemptEntry(entry) !== null) || trace.some(event => traceCode(event) !== null);
  return failed ? buildFailureBrief(attempts, trace, findings) : Object.freeze([]);
}

/** Wire form for `repair.failureBrief`; at most `FAILURE_BRIEF_MAX_CHARS` characters by construction. */
export function serializeFailureBrief(brief: readonly FailureBriefEntry[]): string {
  return JSON.stringify(brief);
}
