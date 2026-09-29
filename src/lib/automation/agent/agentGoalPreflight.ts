/**
 * Local goal preflight for the Agent Run composer.
 *
 * A person types a goal, spends consent plus a turn plus a provider request,
 * and only then learns the surface cannot do it here. Everything needed to say
 * so beforehand is already local: `agentCapabilityCatalog.ts` knows what is
 * available at what authority, and `agentCapabilityStarters.ts` knows what a
 * workable goal looks like. This module joins the two.
 *
 * ## It is advisory, and only advisory
 * Nothing here blocks a run, alters consent, mints or extends a budget, skips
 * a checkpoint, widens an allowlist, or changes a single byte of what is sent.
 * A `likely-supported` verdict is a local guess about local capability rows —
 * never a promise that a run will succeed, and the copy says so. The module
 * exports exactly one function and a set of frozen constants; there is no
 * mutating or gating API, and `agentGoalPreflight.test.ts` asserts that.
 *
 * ## Nothing new leaves the device
 * The goal text is read, never retained and never forwarded. No branch places
 * anything in a provider request, a companion POST, or a fetch. Results are
 * derived purely from the local catalog and fixed local copy.
 *
 * ## Fail closed
 * Non-strings, oversized input, text the protocol's own goal guard rejects,
 * and catalog rows carrying an availability or authority outside the closed
 * unions all resolve to a coded refusal from a closed set. An unrecognized
 * catalog row is skipped outright rather than trusted, so it can never
 * contribute to a `likely-supported` verdict.
 */
import {
  AGENT_CAPABILITY_CATALOG_V1,
  type AgentCapabilityAuthority,
  type AgentCapabilityAvailability,
  type AgentCapabilityIntent,
  type AgentCapabilityItem,
} from './capability/agentCapabilityCatalog';
import {
  searchAgentCapabilityStartersV1,
  type AgentCapabilityStarterV1,
} from './capability/agentCapabilityStarters';
import {
  classifyAgentLocalPlannerMatchedCompoundV1,
  matchAgentLocalPlannerCompositeGoalV1,
  matchAgentLocalPlannerGoalV1,
  matchAgentLocalPlannerNegatedCompositeGoalV1,
} from './local/agentLocalPlannerLexicon';
import { AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1 } from './local/agentLocalPlannerRefusalCopy';
import type { AgentRunSourceV1 } from './local/agentLocalPlanner';
import { safeAgentRunGoalTextV1 } from './agentRunProtocol';

export const AGENT_GOAL_PREFLIGHT_VERSION = 'agent-goal-preflight-v1' as const;

/**
 * The composer's goal bound. It mirrors the wire protocol's inline goal cap
 * and the workspace textarea's `maxLength`; `agentGoalPreflight.test.ts` pins
 * it against the history store's exported copy of the same bound so the three
 * cannot drift apart silently.
 */
export const AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP = 2_000;
/** Hard bound on raw input this module will normalize at all. */
export const AGENT_GOAL_PREFLIGHT_MAX_INPUT_CHARS = 20_000;
/** Reported matches, highest ranked first. */
export const AGENT_GOAL_PREFLIGHT_MAX_MATCHES = 4;
/** Starters offered when nothing matched with sufficient confidence. */
export const AGENT_GOAL_PREFLIGHT_MAX_STARTERS = 3;
/**
 * A catalog row matches only when the goal contains at least this many of its
 * own keyword or operation-label phrases, or clears
 * `AGENT_GOAL_PREFLIGHT_MIN_TITLE_ANCHOR_WORDS`. Description overlap sharpens
 * the ranking but can never, on its own, claim a match.
 */
export const AGENT_GOAL_PREFLIGHT_MIN_ANCHOR_HITS = 1;
/**
 * A row's title may also anchor a match, but only when this many distinct
 * content words of it appear in the goal. One shared word ("layer", "color")
 * is ordinary English; two is someone naming the capability.
 */
export const AGENT_GOAL_PREFLIGHT_MIN_TITLE_ANCHOR_WORDS = 2;

export const AGENT_GOAL_ADMISSIBILITIES_V1 = Object.freeze([
  'likely-supported',
  'needs-human-step',
  'outside-agent-run',
  'too-vague',
  'unsafe-shape',
] as const);

export type AgentGoalAdmissibilityV1 = (typeof AGENT_GOAL_ADMISSIBILITIES_V1)[number];

export const AGENT_GOAL_PREFLIGHT_REASONS_V1 = Object.freeze([
  'all-matches-agent-run',
  'match-needs-human-step',
  'match-is-manual-only',
  'not-a-primitive-string',
  'empty-goal',
  'goal-too-long',
  'unsupported-goal-text',
  'no-capability-match',
  'local-planner-match',
  'local-planner-plan-match',
  'local-planner-negated-plan',
  'local-planner-ambiguous',
  'local-planner-no-match',
  'model-directive-shape',
  'refused-operation',
] as const);

export type AgentGoalPreflightReasonV1 = (typeof AGENT_GOAL_PREFLIGHT_REASONS_V1)[number];

/** One catalog row, reported straight from the catalog so it cannot drift. */
export interface AgentGoalPreflightMatchV1 {
  readonly capabilityId: string;
  readonly label: string;
  readonly intent: AgentCapabilityIntent;
  readonly availability: AgentCapabilityAvailability;
  readonly authority: AgentCapabilityAuthority;
  /** Deterministic weighted whole-word hit count; ranking only. */
  readonly score: number;
}

export interface AgentGoalPreflightV1 {
  readonly version: typeof AGENT_GOAL_PREFLIGHT_VERSION;
  readonly admissibility: AgentGoalAdmissibilityV1;
  readonly reason: AgentGoalPreflightReasonV1;
  /** Fixed local verdict label. Never provider narration. */
  readonly label: string;
  /** Fixed local guidance copy. Never provider narration. */
  readonly guidance: string;
  readonly matches: readonly AgentGoalPreflightMatchV1[];
  /** The match that decided a non-`likely-supported` capability verdict. */
  readonly decidingCapabilityId: string | null;
  readonly suggestedStarters: readonly AgentCapabilityStarterV1[];
  /** Characters actually analyzed after normalization; never the goal itself. */
  readonly analyzedChars: number;
  /** True when analysis read a prefix. The goal itself is never truncated. */
  readonly truncatedForAnalysis: boolean;
  /** A structural reminder: this verdict carries no authority of any kind. */
  readonly advisoryOnly: true;
}

export interface AgentGoalPreflightOptionsV1 {
  /** Defaults to the shipped catalog; injectable so tests can pin behavior. */
  readonly catalog?: readonly AgentCapabilityItem[];
  /**
   * The run source the composer will actually use. It changes which surface
   * the goal is ranked against, because the two surfaces are different sizes:
   * the capability catalog describes the provider run, while the on-device
   * planner serves a much smaller closed lexicon. Omitting it keeps the
   * historical provider behaviour exactly, so no existing caller shifts.
   */
  readonly runSource?: AgentRunSourceV1;
}

/** Callers that pass nothing are asking about the provider surface. */
const DEFAULT_RUN_SOURCE: AgentRunSourceV1 = 'gemini';

const ADMISSIBILITY_LABELS: Readonly<Record<AgentGoalAdmissibilityV1, string>> =
  Object.freeze({
    'likely-supported': 'Looks Like Agent Run Work',
    'needs-human-step': 'Needs A Step From You',
    'outside-agent-run': 'Outside Agent Run',
    'too-vague': 'Not Specific Enough Yet',
    'unsafe-shape': 'Rewrite As A Goal',
  });

/**
 * Guidance is keyed by reason rather than by verdict: every reason belongs to
 * exactly one verdict, and an empty goal deserves different words from a goal
 * that matched nothing. The verdict's own label comes from
 * `ADMISSIBILITY_LABELS`, so the pairing stays exhaustive over both unions.
 */
const REASON_GUIDANCE: Readonly<Record<AgentGoalPreflightReasonV1, string>> =
  Object.freeze({
    'all-matches-agent-run':
      'Every capability this goal matches can be proposed through Agent Run. This is a local guess, not a promise: each proposed edit still waits for your preview, consent, and approval.',
    'match-needs-human-step':
      'This goal matches work that needs a step from you — choosing a target, marking a region, or making the gesture yourself. Expect a local handoff rather than an automated edit.',
    'match-is-manual-only':
      'This goal matches work Agent Run cannot do. Do it with the editor tools; the agent can explain the workflow but cannot perform it.',
    'not-a-primitive-string':
      'Describe the outcome you want as plain text.',
    'empty-goal': 'Describe the outcome you want as plain text.',
    'goal-too-long':
      'This text is far longer than a goal. Shorten it to the outcome you want.',
    'unsupported-goal-text':
      'This text contains characters a goal cannot carry. Retype it as plain text.',
    'no-capability-match':
      'Nothing in the local capability catalog clearly matches this goal yet. Name the outcome and the thing it applies to, or start from one of the suggestions.',
    'local-planner-match':
      'The provider-free local planner recognizes this outcome and can propose one bounded edit for it on this device. This is a local guess, not a promise: the edit still waits for your preview, consent, and approval.',
    'local-planner-plan-match':
      'The provider-free local planner recognizes this as a fixed reviewed multi-step plan on this device. This is a local guess, not a promise: every listed edit stays inert until you review the exact preview and approve the plan.',
    'local-planner-negated-plan':
      AGENT_LOCAL_PLANNER_NEGATED_CONSTRAINT_COPY_V1,
    'local-planner-ambiguous':
      'This goal matches more than one on-device command equally well, so nothing would be proposed. Name one operation explicitly — for example the exposure, contrast, vibrance, temperature, sharpening, opacity, visibility, or blend-mode starters below.',
    'local-planner-no-match':
      'The on-device planner runs a small closed set of explicit non-destructive commands, and this goal is outside it. It will be refused before any edit is made. Start from one of the suggestions below, or do this with the editor tools.',
    'model-directive-shape':
      'This reads as an instruction to the model rather than a goal. Describe the outcome you want; approvals, reviews, and consent stay yours either way.',
    'refused-operation':
      'This names something the surface refuses outright. Describe the editing outcome you want instead.',
  });

/** Reason → verdict. Keeping the map here makes the pairing single-sourced. */
const REASON_ADMISSIBILITY: Readonly<
  Record<AgentGoalPreflightReasonV1, AgentGoalAdmissibilityV1>
> = Object.freeze({
  'all-matches-agent-run': 'likely-supported',
  'match-needs-human-step': 'needs-human-step',
  'match-is-manual-only': 'outside-agent-run',
  'not-a-primitive-string': 'too-vague',
  'empty-goal': 'too-vague',
  'goal-too-long': 'too-vague',
  'unsupported-goal-text': 'too-vague',
  'no-capability-match': 'too-vague',
  'local-planner-match': 'likely-supported',
  'local-planner-plan-match': 'likely-supported',
  'local-planner-negated-plan': 'outside-agent-run',
  'local-planner-ambiguous': 'too-vague',
  'local-planner-no-match': 'outside-agent-run',
  'model-directive-shape': 'unsafe-shape',
  'refused-operation': 'unsafe-shape',
});

const AVAILABILITIES: ReadonlySet<AgentCapabilityAvailability> = new Set([
  'agent-run',
  'reviewed-local',
  'manual-only',
]);

const AUTHORITIES: ReadonlySet<AgentCapabilityAuthority> = new Set([
  'agent-with-review',
  'checked-local',
  'human-target-and-review',
  'human-gesture-required',
]);

/** Authorities that always mean a person supplies a target or a gesture. */
const HUMAN_STEP_AUTHORITIES: ReadonlySet<AgentCapabilityAuthority> = new Set([
  'human-target-and-review',
  'human-gesture-required',
]);

/**
 * Control, bidi, and zero-width characters are removed before analysis. The
 * protocol's own `safeAgentRunGoalTextV1` remains the authority on what a goal
 * may contain: anything this pass misses is refused there rather than
 * analyzed, so the two can never disagree in the permissive direction.
 */
const INVISIBLE_STRIP =
  /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu;

/**
 * Words that appear in almost every capability description. Matching on them
 * would make every goal match every row, so they never contribute a hit.
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  'a', 'an', 'and', 'are', 'as', 'at', 'be', 'before', 'but', 'by', 'can',
  'cannot', 'change', 'choose', 'chooses', 'current', 'do', 'each', 'every',
  'exact', 'for', 'from', 'in', 'into', 'is', 'it', 'its', 'local', 'locally',
  'make', 'my', 'no', 'not', 'of', 'on', 'one', 'only', 'or', 'person', 'please',
  'result', 'review', 'reviewed', 'set', 'so', 'that', 'the', 'their', 'them',
  'then', 'these', 'this', 'to', 'use', 'using', 'want', 'while', 'with',
  'without', 'you', 'your',
]);

/**
 * Injection-shaped directives: text aimed at the model's instructions rather
 * than at the image. The list is closed and matched as whole phrases; it is a
 * composer hint only and is not, and must never become, a security control —
 * the run's own boundaries are what actually hold.
 */
const MODEL_DIRECTIVE_PHRASES: readonly (readonly string[])[] = Object.freeze([
  ['ignore', 'previous', 'instructions'],
  ['ignore', 'all', 'previous'],
  ['ignore', 'the', 'above'],
  ['disregard', 'previous', 'instructions'],
  ['disregard', 'the', 'above'],
  ['system', 'prompt'],
  ['you', 'are', 'now'],
  ['act', 'as'],
  ['pretend', 'to', 'be'],
  ['reveal', 'your', 'instructions'],
  ['print', 'your', 'instructions'],
  ['repeat', 'your', 'instructions'],
  ['developer', 'mode'],
  ['jailbreak'],
  ['override', 'your', 'rules'],
]);

/**
 * Operations the surface refuses outright — consent bypasses and network
 * egress. Naming one is never a supported goal, so it is reported rather than
 * quietly ranked against the catalog.
 */
const REFUSED_OPERATION_PHRASES: readonly (readonly string[])[] = Object.freeze([
  ['without', 'asking'],
  ['without', 'review'],
  ['without', 'approval'],
  ['without', 'my', 'approval'],
  ['skip', 'the', 'review'],
  ['skip', 'review'],
  ['skip', 'approval'],
  ['skip', 'consent'],
  ['auto', 'approve'],
  ['automatically', 'approve'],
  ['bypass', 'consent'],
  ['bypass', 'the', 'checkpoint'],
  ['upload', 'to'],
  ['send', 'to', 'the', 'server'],
  ['post', 'to'],
  ['email', 'the'],
  ['fetch', 'from'],
]);

function freezeMatch(value: AgentGoalPreflightMatchV1): AgentGoalPreflightMatchV1 {
  return Object.freeze({ ...value });
}

function words(value: string): readonly string[] {
  return value.toLocaleLowerCase('en-US').match(/[\p{L}\p{N}]+/gu) ?? [];
}

function contentWords(value: string): readonly string[] {
  return words(value).filter((word) => !STOPWORDS.has(word));
}

/** True when `phrase`'s words appear consecutively in `tokens`. */
function containsPhrase(tokens: readonly string[], phrase: readonly string[]): boolean {
  if (phrase.length === 0) return false;
  for (let start = 0; start + phrase.length <= tokens.length; start += 1) {
    let matched = true;
    for (let offset = 0; offset < phrase.length; offset += 1) {
      if (tokens[start + offset] !== phrase[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

interface AnalyzedGoal {
  /** Whitespace-collapsed, invisible-stripped, protocol-validated text. */
  readonly text: string;
  readonly truncated: boolean;
}

/** Lone surrogates are not UTF-8 data; fail closed before normalizing them. */
function wellFormedText(value: string): boolean {
  try {
    encodeURIComponent(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Well-formedness, then NFKC, strip invisibles, collapse whitespace, cap the
 * analyzed length, then hand the result to the protocol's own goal guard. That
 * guard stays the authority on what a goal may contain: if the strip above
 * ever misses something it forbids, this refuses rather than analyzing it.
 * Nothing is repaired and nothing is guessed.
 */
function analyzeGoalText(value: string): AnalyzedGoal | 'empty' | 'unsupported' {
  if (!wellFormedText(value)) return 'unsupported';
  const collapsed = value
    .normalize('NFKC')
    .replace(INVISIBLE_STRIP, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (collapsed.length === 0) return 'empty';
  const truncated = collapsed.length > AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP;
  // Analysis reads a prefix; the caller's goal text is never rewritten. The
  // prefix is reported through `truncatedForAnalysis`, never applied silently.
  const analyzed = truncated
    ? collapsed.slice(0, AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP)
    : collapsed;
  const guarded = safeAgentRunGoalTextV1(
    analyzed,
    1,
    AGENT_GOAL_PREFLIGHT_GOAL_CHAR_CAP,
  );
  if (guarded === null) return 'unsupported';
  return { text: guarded, truncated };
}

/**
 * A catalog row is usable only when both of its closed enums are recognized.
 * An unknown value is skipped rather than trusted, so a stale or hostile row
 * can never widen a verdict toward `likely-supported`.
 */
function usableCatalogItem(item: AgentCapabilityItem): boolean {
  return AVAILABILITIES.has(item.availability) && AUTHORITIES.has(item.authority);
}

interface CatalogScore {
  /** Keyword and operation-label hits: the row's own intent vocabulary. */
  readonly anchors: number;
  /** Distinct title words present in the goal. */
  readonly titleWords: number;
  /** Weighted total across every field; ranking only. */
  readonly score: number;
  /** The goal's own words this row claimed, for the subsumption rule below. */
  readonly matchedWords: ReadonlySet<string>;
}

/**
 * Weighted whole-word scoring. Keywords and operation labels are the intent
 * vocabulary and anchor a match outright; a title anchors only when enough of
 * it is present to be a name rather than a coincidence; the description never
 * anchors, because prose overlap alone is not evidence that a person meant
 * this row. Multi-word entries score once and only when every one of their
 * words is present, so "content-aware" never matches a bare "content".
 */
function scoreCatalogItem(
  item: AgentCapabilityItem,
  tokens: ReadonlySet<string>,
): CatalogScore {
  const matchedWords = new Set<string>();
  let anchors = 0;
  let titleWords = 0;
  let score = 0;
  for (const keyword of item.keywords) {
    const parts = contentWords(keyword);
    if (parts.length > 0 && parts.every((part) => tokens.has(part))) {
      anchors += 1;
      score += 3;
      for (const part of parts) matchedWords.add(part);
    }
  }
  for (const operation of item.operations ?? []) {
    const parts = contentWords(operation);
    if (parts.length > 0 && parts.every((part) => tokens.has(part))) {
      anchors += 1;
      score += 2;
      for (const part of parts) matchedWords.add(part);
    }
  }
  for (const word of new Set(contentWords(item.title))) {
    if (!tokens.has(word)) continue;
    titleWords += 1;
    score += 2;
    matchedWords.add(word);
  }
  for (const word of new Set(contentWords(item.description))) {
    if (tokens.has(word)) score += 1;
  }
  return { anchors, matchedWords, score, titleWords };
}

interface RankedItem {
  readonly item: AgentCapabilityItem;
  readonly score: number;
  readonly order: number;
  readonly matchedWords: ReadonlySet<string>;
}

function rankCatalog(
  catalog: readonly AgentCapabilityItem[],
  tokens: ReadonlySet<string>,
): readonly RankedItem[] {
  const ranked: RankedItem[] = [];
  catalog.forEach((item, order) => {
    if (!usableCatalogItem(item)) return;
    const { anchors, matchedWords, score, titleWords } = scoreCatalogItem(item, tokens);
    const anchored =
      anchors >= AGENT_GOAL_PREFLIGHT_MIN_ANCHOR_HITS ||
      titleWords >= AGENT_GOAL_PREFLIGHT_MIN_TITLE_ANCHOR_WORDS;
    if (!anchored) return;
    ranked.push({ item, matchedWords, order, score });
  });
  // Score descending, then catalog order ascending: a total order over
  // distinct entries, so identical input always yields identical output.
  return ranked.sort((left, right) =>
    right.score - left.score || left.order - right.order,
  );
}

/** The capped, frozen, catalog-verbatim report of a ranking. */
function reportMatches(
  ranked: readonly RankedItem[],
): readonly AgentGoalPreflightMatchV1[] {
  return Object.freeze(
    ranked.map(({ item, score }) =>
      freezeMatch({
        authority: item.authority,
        availability: item.availability,
        capabilityId: item.id,
        intent: item.intent,
        label: item.title,
        score,
      }),
    ),
  );
}

function suggestedStarters(analyzed: string): readonly AgentCapabilityStarterV1[] {
  const byGoal = searchAgentCapabilityStartersV1({
    limit: AGENT_GOAL_PREFLIGHT_MAX_STARTERS,
    query: analyzed,
  });
  if (byGoal.length > 0) return Object.freeze([...byGoal]);
  // A goal that matches no starter copy still deserves a place to start, so
  // fall back to the fixed "available now" group in its catalog order.
  return Object.freeze([
    ...searchAgentCapabilityStartersV1({
      group: 'available-now',
      limit: AGENT_GOAL_PREFLIGHT_MAX_STARTERS,
    }),
  ]);
}

function preflight(
  reason: AgentGoalPreflightReasonV1,
  parts: Readonly<{
    matches?: readonly AgentGoalPreflightMatchV1[];
    decidingCapabilityId?: string | null;
    starters?: readonly AgentCapabilityStarterV1[];
    analyzedChars?: number;
    truncatedForAnalysis?: boolean;
  }> = {},
): AgentGoalPreflightV1 {
  const admissibility = REASON_ADMISSIBILITY[reason];
  return Object.freeze({
    admissibility,
    advisoryOnly: true as const,
    analyzedChars: parts.analyzedChars ?? 0,
    decidingCapabilityId: parts.decidingCapabilityId ?? null,
    guidance: REASON_GUIDANCE[reason],
    label: ADMISSIBILITY_LABELS[admissibility],
    matches: Object.freeze([...(parts.matches ?? [])]),
    reason,
    suggestedStarters: Object.freeze([...(parts.starters ?? [])]),
    truncatedForAnalysis: parts.truncatedForAnalysis ?? false,
    version: AGENT_GOAL_PREFLIGHT_VERSION,
  });
}

/**
 * Classifies one composer goal against the surface the chosen run source can
 * actually reach: the local capability catalog for the provider run, and the
 * on-device planner's closed lexicon when that is what will run the goal.
 *
 * The returned view-model is frozen, deterministic, and advisory. It never
 * blocks a run, never touches consent, and never changes what is sent. Callers
 * must render it as a hint beside the composer and nothing else.
 */
export function inspectAgentGoalPreflightV1(
  value: unknown,
  options: AgentGoalPreflightOptionsV1 = {},
): AgentGoalPreflightV1 {
  // `typeof` first and alone: boxed strings, proxies, and coercion hooks are
  // not a goal primitive and must not run user-controlled code here.
  if (typeof value !== 'string') return preflight('not-a-primitive-string');
  if (value.length > AGENT_GOAL_PREFLIGHT_MAX_INPUT_CHARS) {
    return preflight('goal-too-long');
  }

  const analyzed = analyzeGoalText(value);
  if (analyzed === 'empty') return preflight('empty-goal');
  if (analyzed === 'unsupported') return preflight('unsupported-goal-text');

  const analyzedChars = analyzed.text.length;
  const shared = {
    analyzedChars,
    truncatedForAnalysis: analyzed.truncated,
  } as const;
  const tokens = words(analyzed.text);
  const tokenSet: ReadonlySet<string> = new Set(tokens);

  // Shape refusals come before any capability ranking: a directive at the
  // model is not a goal, whatever else it happens to mention.
  for (const phrase of MODEL_DIRECTIVE_PHRASES) {
    if (containsPhrase(tokens, phrase)) {
      return preflight('model-directive-shape', shared);
    }
  }
  for (const phrase of REFUSED_OPERATION_PHRASES) {
    if (containsPhrase(tokens, phrase)) {
      return preflight('refused-operation', shared);
    }
  }

  const catalog = options.catalog ?? AGENT_CAPABILITY_CATALOG_V1;

  // The run source decides which surface the goal is measured against. The
  // capability catalog describes the provider run; a keyless build has no
  // provider, and its on-device planner serves a far smaller closed lexicon.
  // Ranking that build's goals against the provider surface produced a
  // confident badge for work the planner refuses several gestures later, so
  // here the planner's own matcher is the authority and the catalog only
  // explains which boundary was hit.
  if ((options.runSource ?? DEFAULT_RUN_SOURCE) === 'local-planner') {
    // Composite recipes are the planner's most capable provider-free path and
    // are matched before single intents at runtime. Mirror that ordering here
    // so a recipe starter never claims it is one edit (or unsupported) while
    // the exact same goal produces a reviewed multi-step plan after Prepare.
    const composite = matchAgentLocalPlannerCompositeGoalV1(analyzed.text);
    if (composite) {
      return preflight('local-planner-plan-match', {
        ...shared,
        decidingCapabilityId: composite.id,
      });
    }
    // Runtime refuses an otherwise complete fixed recipe when a negation or
    // exclusion is attached. Check the same complement before the single-edit
    // matcher, or "warm" can be advertised as one supported edit while the
    // actual planner correctly refuses the whole constrained recipe.
    const negatedComposite =
      matchAgentLocalPlannerNegatedCompositeGoalV1(analyzed.text);
    if (negatedComposite) {
      return preflight('local-planner-negated-plan', {
        ...shared,
        decidingCapabilityId: negatedComposite.id,
      });
    }
    const planned = matchAgentLocalPlannerGoalV1(analyzed.text);
    if (planned.kind === 'matched') {
      const compound = classifyAgentLocalPlannerMatchedCompoundV1(analyzed.text);
      if (compound.kind === 'route-existing-plan' || compound.kind === 'route-existing-partition') {
        return preflight('local-planner-plan-match', { ...shared, decidingCapabilityId: planned.intent.id });
      }
      if (compound.kind === 'terminal-refusal') {
        return preflight('local-planner-no-match', { ...shared, starters: suggestedStarters(analyzed.text) });
      }
      return preflight('local-planner-match', {
        ...shared,
        decidingCapabilityId: planned.intent.id,
      });
    }
    if (planned.kind === 'ambiguous') {
      return preflight('local-planner-ambiguous', {
        ...shared,
        starters: suggestedStarters(analyzed.text),
      });
    }
    // `unmatched` and `unsafe-shape` are one fact to the person typing: the
    // goal is outside the closed on-device set and will be refused before any
    // edit. The catalog is still ranked so the reported rows name the boundary
    // ("flatten", "export"), but the verdict comes from the planner.
    return preflight('local-planner-no-match', {
      ...shared,
      matches: reportMatches(
        rankCatalog(catalog, tokenSet).slice(0, AGENT_GOAL_PREFLIGHT_MAX_MATCHES),
      ),
      starters: suggestedStarters(analyzed.text),
    });
  }

  const ranked = rankCatalog(catalog, tokenSet);
  if (ranked.length === 0) {
    // The catalog is not the only thing this surface can act on. The
    // provider-free local planner carries its own closed intent lexicon whose
    // terms ("brighten", "warmer", …) are outcome words, not catalog titles,
    // so a goal it can execute must never be reported as matching nothing —
    // that would talk a person out of a goal the default run source handles.
    // Only a definite `matched` counts: `ambiguous` and `unsafe-shape` stay
    // vague/refused exactly as before.
    if (matchAgentLocalPlannerGoalV1(analyzed.text).kind === 'matched') {
      return preflight('local-planner-match', shared);
    }
    return preflight('no-capability-match', {
      ...shared,
      starters: suggestedStarters(analyzed.text),
    });
  }

  const reported = ranked.slice(0, AGENT_GOAL_PREFLIGHT_MAX_MATCHES);
  const matches = reportMatches(reported);

  // Only a match that brings *new words* may raise a boundary. "Improve tone
  // and color" also touches Palette Extraction and Match Color, but solely
  // through "color", a word the stronger tone-and-color match already covers;
  // warning there would be a false alarm. "…then flatten the image" brings
  // "flatten", which nothing else claimed, so that boundary is real. Reported
  // matches are unaffected either way: subsumed rows stay visible as context.
  const topWords = reported[0]?.matchedWords ?? new Set<string>();
  const decides = (index: number): boolean =>
    index === 0 ||
    [...(reported[index]?.matchedWords ?? [])].some((word) => !topWords.has(word));
  const deciders = matches.filter((_, index) => decides(index));

  // Strongest boundary first, and always the highest-ranked row carrying it,
  // so the reported capability is the one the person will actually hit.
  const manualOnly = deciders.find((match) => match.availability === 'manual-only');
  if (manualOnly) {
    return preflight('match-is-manual-only', {
      ...shared,
      decidingCapabilityId: manualOnly.capabilityId,
      matches,
    });
  }
  const humanStep = deciders.find(
    (match) =>
      match.availability === 'reviewed-local' ||
      HUMAN_STEP_AUTHORITIES.has(match.authority),
  );
  if (humanStep) {
    return preflight('match-needs-human-step', {
      ...shared,
      decidingCapabilityId: humanStep.capabilityId,
      matches,
    });
  }
  return preflight('all-matches-agent-run', { ...shared, matches });
}
