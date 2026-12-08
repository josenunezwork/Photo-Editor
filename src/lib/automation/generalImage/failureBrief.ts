import type { Attempt, Doubt } from './layerProgramTypes';
import type { RegionalRepairTraceEvent } from './types';

/**
 * Within-task failure brief for repair turns: a pure reducer from the host's own attempt, regional-trace and review
 * finding records to at most three `{ source, code, count, avoid }` entries. Every field comes from a closed table
 * below; no reason text, finding note or photo content is ever copied into the output. A reason string the table
 * does not know yields no entry rather than a guess.
 */

/** Closed failure vocabulary, in tie-break priority order. */
export const FAILURE_BRIEF_CODES = Object.freeze([
  'paid-cap-reached',
  'paid-unavailable',
  'matte-missed-target',
  'no-supported-removal',
  'no-same-photo-donor',
  'repeating-pattern',
  'contour-retained',
  'blocky-texture',
  'seam-step',
  'tonal-ring',
  'hardware-inventory-changed',
  'outside-matte-drift',
  'person-protected',
  'no-improvement',
] as const);
export type FailureBriefCode = typeof FAILURE_BRIEF_CODES[number];

/** Closed source families an entry can name. Critic findings use `review`; paid dispatch gates use `generative`. */
export const FAILURE_BRIEF_SOURCES = Object.freeze([
  'op:remove-mark',
  'inpaint:donor',
  'inpaint:lama',
  'fill:match-ring',
  'generative',
  'fill',
  'inpaint',
  'op',
  'asset',
  'reframe',
  'host',
  'model',
  'query',
  'worker',
  'review',
] as const);
export type FailureBriefSource = typeof FAILURE_BRIEF_SOURCES[number];

/** Fixed avoid line per code: the only prose a brief carries. */
export const FAILURE_BRIEF_AVOID: Readonly<Record<FailureBriefCode, string>> = Object.freeze({
  'paid-cap-reached': 'One paid call already ran; no second paid call this task.',
  'paid-unavailable': 'Paid generation is off here; use local sources.',
  'matte-missed-target': 'The matte missed part of the target; add a find query near it.',
  'no-supported-removal': 'Do not retry remove-mark on this matte; try lama or donor.',
  'no-same-photo-donor': 'No verified repeat exists in this photo; do not retry donor.',
  'repeating-pattern': 'A repeating pattern runs under the mark; local inpaint smears it.',
  'contour-retained': 'The target outline still shows; widen the matte, not the fill.',
  'blocky-texture': 'The fill looks flat or blocky; use a textured source.',
  'seam-step': 'The fill leaves a seam step; change source or matte edge.',
  'tonal-ring': 'The fill tone differs from the surround; do not refill as is.',
  'hardware-inventory-changed': 'Protected detail changed; exclude it from the matte.',
  'outside-matte-drift': 'The edit spilled outside the matte; tighten the matte.',
  'person-protected': 'People are protected; do not edit them.',
  'no-improvement': 'This repair did not improve the draft; do not repeat it.',
});

export interface FailureBriefEntry {
  readonly source: FailureBriefSource;
  readonly code: FailureBriefCode;
  readonly count: number;
  readonly avoid: string;
}

/** Only the finding fields the reducer reads; `note` is deliberately absent. */
export type FailureBriefFinding = Pick<Doubt, 'from' | 'primitive' | 'about'>;
export type FailureBriefTraceEvent = Pick<RegionalRepairTraceEvent, 'admitted' | 'gate'>;

export const FAILURE_BRIEF_MAX_ENTRIES = 3;
/** Count shown per entry is clamped so the serialised size has a fixed bound. */
export const FAILURE_BRIEF_MAX_COUNT = 9;
/** About 140 tokens at four characters per token. */
export const FAILURE_BRIEF_MAX_CHARS = 560;

/**
 * Exact host reason strings (attempt `reason`) and their codes. Literals are copied from their throw sites so this
 * file stays import-free; `failureBrief.test.ts` pins the ones that also live in shared constants.
 */
const EXACT_REASONS: ReadonlyMap<string, FailureBriefCode> = new Map<string, FailureBriefCode>([
  // Worker measured mark removal (measuredMarkRemoval.py) when removalMethod is 0.
  ['The available methods could not establish a supported removal.', 'no-supported-removal'],
  ['The mark boundary crosses a different surface.', 'no-supported-removal'],
  ['There is too little opaque context around the mark.', 'no-supported-removal'],
  ['The mark needs an opaque source region.', 'no-supported-removal'],
  ['Paired local worker mark-removal solver is unavailable for textured regions.', 'no-supported-removal'],
  ['The mark overlaps a repeating vent or louver pattern that local inpainting would smear.', 'repeating-pattern'],
  ['No mark found to remove.', 'matte-missed-target'],
  // Worker donor inpaint (donorInpaint.py, layerSourceProtocol.ts).
  ['No verified same-photo donor patch was available for the masked region.', 'no-same-photo-donor'],
  ['The repeat could not be verified on both sides of the mark.', 'no-same-photo-donor'],
  // Target and footprint refusals.
  ['The mark box does not overlap its target.', 'matte-missed-target'],
  ['The mark has no writable pixels.', 'matte-missed-target'],
  ['LaMa requires a nonempty target mask.', 'matte-missed-target'],
  ['The paid patch no longer has a confirmed target.', 'matte-missed-target'],
  ['The named repair could not be grounded.', 'matte-missed-target'],
  ['Touch-up mark-stroke query found no high-contrast foreground on the soft seam.', 'matte-missed-target'],
  ['The generative repair could not be limited to the removal matte.', 'outside-matte-drift'],
  ['The paid patch no longer has the grounded write footprint.', 'outside-matte-drift'],
  ['The paid patch has no permitted pixels.', 'outside-matte-drift'],
  ['The layer has no permitted pixels.', 'outside-matte-drift'],
  // Host rollbacks after a measured comparison (layerProgramFlow.ts, layerProgramCopy.ts).
  ['The repair left more of the removed mark visible than the current draft.', 'contour-retained'],
  ['The draft still shows a mark or seam that could not be removed safely.', 'contour-retained'],
  ['The repair painted a flatter fill than the draft it replaced.', 'blocky-texture'],
  ['The repair did not improve the reviewed draft.', 'no-improvement'],
  ['The repair leaves the same pixels at full size.', 'no-improvement'],
  ['The proposed repair has already been tried for this finding.', 'no-improvement'],
  ['LaMa did not change the target pixels.', 'no-improvement'],
  ['Patch synthesis is not offered when LaMa can inpaint the region.', 'blocky-texture'],
  ['A seam needs compatible visible edges on both sides of the mark.', 'seam-step'],
  ['Surround-matched fill requires unmasked pixels around the target.', 'tonal-ring'],
  // People and paid availability.
  ['I can’t remove a person with a local fill because it would leave a flat silhouette.', 'person-protected'],
  ['Paid image service is unavailable or outside consent/allowance.', 'paid-unavailable'],
]);

/** Review-finding kind (never its note) to code. Measured doubts restate attempts and are skipped. */
function findingCode(finding: FailureBriefFinding): FailureBriefCode | null {
  if (finding.from !== 'review') return null;
  switch (finding.primitive) {
    case 'edit-effect': return finding.about === 'where' ? 'matte-missed-target' : finding.about === 'what' ? 'contour-retained' : null;
    case 'surface': return 'blocky-texture';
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

/** Wire form for `repair.failureBrief`; at most `FAILURE_BRIEF_MAX_CHARS` characters by construction. */
export function serializeFailureBrief(brief: readonly FailureBriefEntry[]): string {
  return JSON.stringify(brief);
}
