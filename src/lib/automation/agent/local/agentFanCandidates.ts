/**
 * CR5a — the closed candidate layer behind the refusal fan
 * (`.codex/cr5-the-fan.md` §3.1, ADR 0071 decisions 1–3).
 *
 * A keyless local-planner refusal stays exactly what it was: the same object,
 * the same reason code, the same sentence (ADR 0024). This module adds a
 * LOCAL PRESENTATION WRAPPER beside it that carries two to four shipped
 * portable-Look ids derived from one versioned, exact word table.
 *
 * Four properties hold it to that:
 *
 * 1. **Nothing here is a proposal.** The wrapper is never an `AgentProposalV1`,
 *    never enters `AgentTurnResponseV1`, and is never serialized to a provider,
 *    a receipt, a checkpoint, a saved run, or a durable job.
 * 2. **Nothing here is fuzzy.** Tokenization is Unicode-word based, case-folded
 *    and exact. There is no stemming, no synonym search, no preset search, no
 *    LUT, no custom preset, and no score. An unknown word yields an empty array
 *    rather than a "popular" fallback.
 * 3. **Nothing here resolves an unknown id.** `resolveAgentFanCandidateV1`
 *    answers `null` for an id outside the audited catalog and for the whole
 *    `plan:` namespace, which does not ship until CR5d has a plan-less checked
 *    execution path (§9.13). A first-preset fallback here would let registry
 *    drift become a different edit.
 * 4. **Nothing here executes.** The wrapper carries a literal
 *    `executionAuthority: 'none'`; a commit is the UI's separate, labelled
 *    press through the checked local executor.
 */
import {
  AI_TREATMENT_PORTABLE_LOOK_IDS,
  aiTreatmentPortableLookSnapshot,
} from '@/lib/automation/project/aiTreatmentPlan';
import {
  serializeLookPresetSnapshotsCanonical,
  type LookPresetSnapshotV1,
} from '@/lib/automation/project/lookPresetSnapshots';
import type { AgentPlanPresetIdV1 } from '@/lib/automation/agent/plan/agentPlanPresets';
import type {
  AgentLocalPlannerRefusalCodeV1,
  AgentLocalPlannerTurnV1,
  AgentRunSourceV1,
} from '@/lib/automation/agent/local/agentLocalPlanner';

/**
 * The audited portable-Look catalog, declared literally and in catalog order.
 *
 * It is DECLARED rather than derived because the audited table's own id type
 * widens to `string` (`lookPresetSnapshots.ts:37`), so
 * `AI_TREATMENT_PORTABLE_LOOK_IDS[number]` would give `look:${string}` — an
 * open template type that admits any string and would make the closed
 * eligibility of ADR 0071 decision 2 vacuous. Drift between this union and the
 * catalog red-gates `agentFanCandidates.test.ts` (set equality plus a length
 * assertion) instead of silently widening a type.
 */
export type AgentFanPortableLookIdV1 =
  | 'vivid' | 'dramatic' | 'warm-sunset' | 'cool-cinema' | 'vintage'
  | 'matte-fade' | 'portra-soft' | 'bw-film' | 'sepia' | 'dreamy-glow'
  | 'cross-process' | 'teal-orange' | 'bleach-bypass' | 'clarity-pop'
  | 'pencil-sketch' | 'comic-book' | 'oil-painting' | 'lomo'
  | 'tilt-shift-mini' | 'cinematic-flare' | 'retro-dither' | 'vintage-sepia'
  | 'cyanotype' | 'risograph';

export const AGENT_FAN_PORTABLE_LOOK_IDS_V1 = Object.freeze([
  'vivid', 'dramatic', 'warm-sunset', 'cool-cinema', 'vintage',
  'matte-fade', 'portra-soft', 'bw-film', 'sepia', 'dreamy-glow',
  'cross-process', 'teal-orange', 'bleach-bypass', 'clarity-pop',
  'pencil-sketch', 'comic-book', 'oil-painting', 'lomo',
  'tilt-shift-mini', 'cinematic-flare', 'retro-dither', 'vintage-sepia',
  'cyanotype', 'risograph',
] as const) satisfies readonly AgentFanPortableLookIdV1[];

/** The two namespaces. A bare string never guesses which one it is in. */
export type AgentFanPresetIdV1 =
  | `plan:${AgentPlanPresetIdV1}`
  | `look:${AgentFanPortableLookIdV1}`;

/** The half CR5a may present and commit; `plan:` waits for CR5d. */
export type AgentFanShippableIdV1 = `look:${AgentFanPortableLookIdV1}`;

/** The cap is a property of the table, at every document size (§1.11). */
export const AGENT_FAN_MAX_CANDIDATES_V1 = 4;

/**
 * The two refusal reasons a fan may decorate.
 *
 * Unsafe, negated, ambiguous, too-many-step, plan-decision, observation,
 * capability and budget refusals never receive the wrapper: a pretty fallback
 * cannot obscure why those boundaries stopped (§9.2).
 */
export const AGENT_FAN_ELIGIBLE_REFUSAL_CODES_V1 = Object.freeze([
  'goal-unmatched',
  'no-safe-action',
] as const) satisfies readonly AgentLocalPlannerRefusalCodeV1[];

export type AgentFanEligibleRefusalCodeV1 =
  typeof AGENT_FAN_ELIGIBLE_REFUSAL_CODES_V1[number];

/** One versioned row: the exact words that match it, and what it offers. */
export interface AgentFanGoalRowV1 {
  readonly words: readonly string[];
  readonly candidates: readonly AgentFanPresetIdV1[];
}

/**
 * The single versioned source of truth (§1.3).
 *
 * Rows keep BOTH namespaces so the table does not have to be rewritten when
 * CR5d restores `plan:` admission; the shipped cut filters at the end. Matched
 * rows sort by the zero-based index of their earliest matching goal token, then
 * by table order when those tie. Ids expand in the order printed inside each
 * row, deduplicate by first occurrence, and cap at four.
 */
export const AGENT_FAN_GOAL_ROWS_V1: readonly AgentFanGoalRowV1[] = Object.freeze([
  Object.freeze({
    words: Object.freeze(['pop', 'punch', 'punchy']),
    candidates: Object.freeze([
      'look:clarity-pop', 'plan:clarity-boost', 'plan:contrast-punchy', 'look:vivid',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['warm', 'warmer', 'sunset']),
    candidates: Object.freeze([
      'plan:warm-subtle', 'look:warm-sunset', 'look:portra-soft', 'look:vintage',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['cool', 'cooler', 'cinematic']),
    candidates: Object.freeze([
      'plan:cool-subtle', 'look:cool-cinema', 'look:teal-orange', 'look:cyanotype',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['film', 'filmic', 'mood', 'moody']),
    candidates: Object.freeze([
      'look:dramatic', 'look:matte-fade', 'look:portra-soft', 'look:bw-film',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['soft', 'softer', 'dreamy']),
    candidates: Object.freeze([
      'plan:soften-subtle', 'look:dreamy-glow', 'look:portra-soft', 'look:matte-fade',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['vintage', 'retro', 'old']),
    candidates: Object.freeze([
      'look:vintage', 'look:vintage-sepia', 'look:lomo', 'look:retro-dither',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['bold', 'vivid', 'colorful', 'colourful']),
    candidates: Object.freeze([
      'look:vivid', 'plan:saturate-subtle', 'look:clarity-pop', 'look:teal-orange',
    ] as const),
  }),
  Object.freeze({
    words: Object.freeze(['surprise']),
    candidates: Object.freeze([
      'look:cross-process', 'look:cool-cinema', 'look:matte-fade', 'look:vivid',
    ] as const),
  }),
]);

/**
 * The shipped-cut filter (§1.3's review revision).
 *
 * `plan:` ids exist in the table and in the type, and never resolve: a plan
 * preset's only admitted execution channel today is a reviewed plan step
 * (ADR 0034 / ADR 0021), and the fan sits on a finished, plan-less refusal.
 * Removing this filter is CR5d's one-line change.
 */
export function isFanShippableCandidateV1(
  id: AgentFanPresetIdV1,
): id is AgentFanShippableIdV1 {
  return id.startsWith('look:');
}

/**
 * Case-folded Unicode word tokens, in order.
 *
 * Exactness is the point: `warmth` is not `warm`, and no stemmer makes it so.
 */
export function agentFanGoalTokensV1(goal: string): readonly string[] {
  try {
    return Object.freeze(
      goal
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter((token) => token.length > 0),
    );
  } catch {
    return Object.freeze([]);
  }
}

/**
 * The full two-namespace derivation: deterministic, deduplicated, capped.
 *
 * The cap is applied over the union, BEFORE the shipped filter, so the shipped
 * list is always the highest-priority matched row's `look:` half — 2, 3 or 4
 * candidates, never 1 and never 5.
 */
export function agentFanCandidatesForGoalV1(
  goal: string,
): readonly AgentFanPresetIdV1[] {
  const tokens = agentFanGoalTokensV1(goal);
  if (tokens.length === 0) return Object.freeze([]);
  const matched: { readonly offset: number; readonly order: number; readonly row: AgentFanGoalRowV1 }[] = [];
  AGENT_FAN_GOAL_ROWS_V1.forEach((row, order) => {
    let offset = -1;
    for (let index = 0; index < tokens.length; index += 1) {
      if (row.words.includes(tokens[index]!)) { offset = index; break; }
    }
    if (offset >= 0) matched.push({ offset, order, row });
  });
  matched.sort((left, right) => left.offset - right.offset || left.order - right.order);
  const ordered: AgentFanPresetIdV1[] = [];
  for (const entry of matched) {
    for (const candidate of entry.row.candidates) {
      if (ordered.length >= AGENT_FAN_MAX_CANDIDATES_V1) break;
      if (!ordered.includes(candidate)) ordered.push(candidate);
    }
  }
  return Object.freeze(ordered);
}

/** The shipped cut's list: the derivation above with `plan:` refused. */
export function agentFanShippableCandidatesForGoalV1(
  goal: string,
): readonly AgentFanShippableIdV1[] {
  return Object.freeze(agentFanCandidatesForGoalV1(goal).filter(isFanShippableCandidateV1));
}

/**
 * A local, non-cryptographic identity for one goal string.
 *
 * Fixed 32-bit FNV-1a over the UTF-8 bytes of the case-folded goal, so CR5b's
 * reel has a deterministic starting cursor without `Math.random`. It is
 * session-only: it is never persisted, never announced, and never leaves the
 * device — the wrapper that carries it is destroyed with the run.
 */
export function agentFanGoalDigestV1(goal: string): string {
  const bytes = new TextEncoder().encode(goal.toLowerCase());
  let value = 2166136261;
  for (const byte of bytes) value = Math.imul(value ^ byte, 16777619) >>> 0;
  return value.toString(16).padStart(8, '0');
}

/**
 * The local presentation wrapper (ADR 0071 decision 1).
 *
 * `refusal` is the EXACT original object — not a copy, not a widened one — so
 * ADR 0024's byte-identical requirement and the planner's own deep-equality
 * pins stay true.
 */
export interface AgentFanRefusalPresentationV1 {
  readonly kind: 'agent-fan-refusal-presentation-v1';
  readonly refusal: Extract<AgentLocalPlannerTurnV1, { readonly kind: 'refusal' }>;
  /** CR5a populates this with `AgentFanShippableIdV1` values only. */
  readonly fanCandidates: readonly AgentFanPresetIdV1[];
  readonly source: Readonly<{
    documentId: string;
    revision: number;
    activeLayerId: string;
    goalDigest: string;
    runId: string;
  }>;
  readonly executionAuthority: 'none';
}

export interface DeriveAgentFanRefusalPresentationInputV1 {
  readonly turn: AgentLocalPlannerTurnV1;
  readonly runSource: AgentRunSourceV1;
  readonly goal: string;
  readonly documentId: string;
  readonly revision: number;
  readonly activeLayerId: string;
  readonly runId: string;
}

/**
 * Wraps an eligible keyless refusal, or answers `null`.
 *
 * An eligible refusal with no matched row carries `fanCandidates: []` — an
 * honest empty, not a generic "popular Looks" fallback (§1.3.6).
 */
export function deriveAgentFanRefusalPresentationV1(
  input: DeriveAgentFanRefusalPresentationInputV1,
): AgentFanRefusalPresentationV1 | null {
  const { turn } = input;
  if (turn.kind !== 'refusal') return null;
  if (input.runSource !== 'local-planner') return null;
  if (!(AGENT_FAN_ELIGIBLE_REFUSAL_CODES_V1 as readonly string[]).includes(turn.reasonCode)) {
    return null;
  }
  if (input.documentId.length === 0 || input.activeLayerId.length === 0) return null;
  if (!Number.isSafeInteger(input.revision)) return null;
  return Object.freeze({
    kind: 'agent-fan-refusal-presentation-v1' as const,
    refusal: turn,
    fanCandidates: agentFanShippableCandidatesForGoalV1(input.goal),
    source: Object.freeze({
      documentId: input.documentId,
      revision: input.revision,
      activeLayerId: input.activeLayerId,
      goalDigest: agentFanGoalDigestV1(input.goal),
      runId: input.runId,
    }),
    executionAuthority: 'none' as const,
  });
}

/**
 * One resolved candidate.
 *
 * `previewDigest` is the audited snapshot's own canonical serialization, not a
 * hash: it is the exact string the preview and the commit must agree on, and
 * it comes from the shipped serializer rather than a local one.
 */
export type ResolvedAgentFanCandidateV1 = Readonly<{
  presetId: AgentFanShippableIdV1;
  source: 'look';
  label: string;
  snapshot: LookPresetSnapshotV1;
  previewDigest: string;
}>;

/**
 * Resolves one namespaced id against the audited catalog, or refuses.
 *
 * The unknown-id branch is the guard §11's M1 neutralises: replacing this
 * `null` with the first portable Look would let a drifted or hostile id become
 * a different, unrequested edit.
 */
export function resolveAgentFanCandidateV1(
  id: string,
): ResolvedAgentFanCandidateV1 | null {
  if (!id.startsWith('look:')) return null;
  const lookId = id.slice('look:'.length);
  if (!(AGENT_FAN_PORTABLE_LOOK_IDS_V1 as readonly string[]).includes(lookId)) return null;
  const snapshot = aiTreatmentPortableLookSnapshot(lookId);
  if (!snapshot) return null;
  let previewDigest: string;
  try {
    previewDigest = serializeLookPresetSnapshotsCanonical([snapshot]);
  } catch {
    return null;
  }
  return Object.freeze({
    presetId: id as AgentFanShippableIdV1,
    source: 'look' as const,
    label: snapshot.label,
    snapshot,
    previewDigest,
  });
}

/**
 * The declared union against the live catalog, as a runtime predicate.
 *
 * Exported so the fan surface can refuse to mount at all on catalog drift
 * rather than rendering a candidate whose snapshot it cannot resolve.
 */
export function agentFanCatalogMatchesV1(): boolean {
  const catalog = new Set(AI_TREATMENT_PORTABLE_LOOK_IDS);
  if (catalog.size !== AGENT_FAN_PORTABLE_LOOK_IDS_V1.length) return false;
  return AGENT_FAN_PORTABLE_LOOK_IDS_V1.every((id) => catalog.has(id));
}
