/**
 * CR2 — direction-only keyless preset routing for the local planner.
 *
 * This module is DATA plus one pure resolver. It performs no I/O, reads no
 * DOM, calls no provider, and holds no authority of its own. Its entire job is
 * to answer one narrow question: *when the closed lexicon matched exactly one
 * intent but its direct builder refused `incomplete-command` because the
 * operator stated no value, is there exactly one shipped preset the goal's own
 * words unambiguously name?*
 *
 * What it does NOT do, deliberately:
 *
 * 1. **It never authors a number.** Every parameter value comes from
 *    `AGENT_PLAN_PRESETS_V1` (ADR 0034) — repository-authored, test-pinned,
 *    audited constants. This file copies no literal out of that table; it
 *    reads the live preset and re-derives the act *shape* only.
 * 2. **It never launders a failed value.** A goal that tried to state a
 *    magnitude — digits, signs, fractions, percentages, number words, or a
 *    parameter label sitting next to an assignment cue — is refused, not
 *    substituted. A malformed `500` must never quietly become `0.18`.
 * 3. **It never widens scope.** A spatial qualifier (`background`, `face`,
 *    `only`, `layer`, …) refuses before any plan exists, so the ADR 0021
 *    approved-plan waiver can never make a whole-document preset executable
 *    for prose that asked for a region.
 * 4. **It grants nothing.** The caller places the returned `presetId` on an
 *    INERT first-turn plan proposal. Admission (`presetPlanAdmission.ts`)
 *    displays the concrete values, the operator approves them on the card, and
 *    execution still runs through the unchanged ADR 0021 `approvedPlanStep`,
 *    parser clamps, mutation checkpoint, and commit witness.
 *
 * Act-derivation note (the one duplication in this design, and its guard):
 * the repository's canonical preset→act builder is `buildResolution` behind
 * `admitAgentPresetPlanStepV1`, which lives on the UI side of the layer
 * boundary. Importing it here would introduce a `src/lib` → `src/ui` edge, so
 * this module re-derives the same `{ action, target, op, params }` shape the
 * local builders already hand-build. The routing test asserts deep equality
 * against `admitAgentPresetPlanStepV1(step, goal).act` for every routed id —
 * that assertion is the only thing keeping the two derivations in step, and
 * weakening it is how this design would fail silently.
 */

import { getOpDefinition } from '@/engine/ops/registry';
import {
  AGENT_PLAN_PRESETS_V1,
  type AgentPlanPresetIdV1,
} from '@/lib/automation/agent/plan/agentPlanPresets';
import {
  AGENT_LOCAL_PLANNER_NEGATION_TERMS_V1,
  normalizeAgentLocalPlannerGoalTextV1,
  type AgentLocalPlannerBuildV1,
  type AgentLocalPlannerExpectationPredictionV1,
  type AgentLocalPlannerIntentIdV1,
  type AgentLocalPlannerIntentV1,
  type AgentLocalPlannerToolV1,
} from './agentLocalPlannerLexicon';

const freeze = <T,>(value: T): T => Object.freeze(value);

/* ------------------------------------------------------------------ *
 * Closed vocabulary
 * ------------------------------------------------------------------ */

/**
 * Why a goal did not receive a preset. Every member is produced by the test
 * suite; the resolver can return no other code.
 */
export const AGENT_LOCAL_PLANNER_PRESET_ROUTE_REFUSALS_V1 = freeze([
  'not-incomplete-command',
  'numeric-present',
  'attempted-binding',
  'negated',
  'reverse-qualified',
  'spatial-qualified',
  'unknown-residue',
  'no-route',
  'conflicting-route',
  'preset-mismatch',
] as const);

export type AgentLocalPlannerPresetRouteRefusalV1 =
  typeof AGENT_LOCAL_PLANNER_PRESET_ROUTE_REFUSALS_V1[number];

export type AgentLocalPlannerPresetRouteOutcomeV1 =
  | Readonly<{
      kind: 'preset';
      intentId: AgentLocalPlannerIntentIdV1;
      presetId: AgentPlanPresetIdV1;
      act: Readonly<{ tool: AgentLocalPlannerToolV1; args: Readonly<Record<string, unknown>> }>;
      /** The preset's own closed template, verbatim — never the intent's. */
      expectationTemplate: readonly AgentLocalPlannerExpectationPredictionV1[];
    }>
  | Readonly<{ kind: 'refusal'; reason: AgentLocalPlannerPresetRouteRefusalV1 }>;

/**
 * One frozen route rule. `requires` is a conjunction of disjunctions: EVERY
 * group must contribute at least one present whole word. `excludes` is the
 * tie-breaker — a word here disqualifies the rule so a more specific sibling
 * rule wins without depending on array order.
 */
export interface AgentLocalPlannerPresetRouteRuleV1 {
  readonly intentId: AgentLocalPlannerIntentIdV1;
  readonly requires: readonly (readonly string[])[];
  readonly excludes: readonly string[];
  readonly presetId: AgentPlanPresetIdV1;
}

const rule = (value: AgentLocalPlannerPresetRouteRuleV1): AgentLocalPlannerPresetRouteRuleV1 =>
  freeze({
    ...value,
    requires: freeze(value.requires.map((group) => freeze([...group]))),
    excludes: freeze([...value.excludes]),
  });

/**
 * The pinned table: 13 rules over six intents selecting 12 of the 23 shipped
 * preset ids.
 *
 * Deliberate absences, each with a written reason:
 *
 * - **`adjust-vibrance` (four rules that are not here).** `saturate-subtle`
 *   and `desaturate-subtle` ship an empty `expectationTemplate`, and the
 *   intent ships empty `inspectionGroups`, both because the closed metric
 *   vocabulary has no chroma scalar. With no honest observation group there is
 *   no baseline read, a one-row plan is below `AGENT_PLAN_MIN_STEPS_V1`, and
 *   the only way to keep vibrance would be to manufacture a brightness read
 *   for a chroma edit. A later lane that adds an honest chroma metric restores
 *   these rows unchanged.
 * - **`warm-strong`.** "a bit", "slightly", "noticeably" are not yet a shared,
 *   pinned intensity grammar. Guessing one here would author a magnitude.
 * - **Posterize, solarize, invert, sepia, and the layer presets.** These are
 *   categorical or target-bearing commands, not signed magnitudes.
 */
export const AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1: readonly AgentLocalPlannerPresetRouteRuleV1[] = freeze([
  rule({ intentId: 'adjust-color-temperature', requires: [['warm', 'warmth', 'warmer']], excludes: [], presetId: 'warm-subtle' }),
  rule({ intentId: 'adjust-color-temperature', requires: [['cool', 'cooler']], excludes: [], presetId: 'cool-subtle' }),
  rule({ intentId: 'adjust-brightness-contrast', requires: [['brighten', 'brighter']], excludes: [], presetId: 'brighten-subtle' }),
  rule({ intentId: 'adjust-brightness-contrast', requires: [['darken', 'darker']], excludes: [], presetId: 'darken-subtle' }),
  rule({
    intentId: 'adjust-brightness-contrast',
    requires: [['contrast'], ['punchy', 'punchier']],
    excludes: [],
    presetId: 'contrast-punchy',
  }),
  rule({
    intentId: 'adjust-brightness-contrast',
    requires: [['contrast'], ['add', 'increase', 'boost', 'more']],
    // The punchy rule outranks the generic contrast-increase rule.
    excludes: ['punchy', 'punchier'],
    presetId: 'contrast-subtle',
  }),
  rule({
    intentId: 'adjust-exposure',
    requires: [['exposure', 'stops'], ['brighten', 'brighter', 'increase', 'raise', 'lift', 'boost', 'more']],
    excludes: [],
    presetId: 'exposure-brighten',
  }),
  rule({
    intentId: 'adjust-exposure',
    requires: [['exposure', 'stops'], ['darken', 'darker', 'decrease', 'lower', 'reduce', 'drop', 'less']],
    excludes: [],
    presetId: 'exposure-darken',
  }),
  rule({ intentId: 'adjust-sharpen', requires: [['sharpen', 'sharper', 'unsharp']], excludes: [], presetId: 'sharpen-crisp' }),
  rule({
    intentId: 'adjust-sharpen',
    requires: [['sharpness'], ['add', 'increase', 'boost', 'more']],
    excludes: [],
    presetId: 'sharpen-crisp',
  }),
  rule({
    intentId: 'adjust-vignette',
    requires: [['vignette'], ['add', 'apply', 'touch', 'subtle', 'slight', 'little', 'soft', 'dark']],
    excludes: [],
    presetId: 'vignette-subtle',
  }),
  rule({
    intentId: 'adjust-clarity',
    requires: [['clarity'], ['add', 'increase', 'boost', 'more']],
    excludes: [],
    presetId: 'clarity-boost',
  }),
  rule({
    intentId: 'adjust-clarity',
    // `soften-subtle` is a SHIPPED negative-clarity preset, not a new value.
    requires: [['clarity'], ['decrease', 'lower', 'reduce', 'less']],
    excludes: [],
    presetId: 'soften-subtle',
  }),
]);

/**
 * The frozen filler set the shipped starters need. Deliberately small: these
 * are function words and whole-document target words, never magnitudes and
 * never operation vocabulary.
 */
export const AGENT_LOCAL_PLANNER_PRESET_ROUTE_FILLER_V1: readonly string[] = freeze([
  'make', 'it', 'this', 'the', 'photo', 'image', 'whole', 'document',
  'a', 'an', 'bit', 'little', 'slight', 'slightly', 'touch', 'please',
  'up', 'down', 'to', 'of',
]);

/**
 * Reverse qualifiers. Present beside a positive-only term, they mean the
 * operator asked for the opposite of what the matched signal points at, so the
 * route refuses rather than trusting rule order or same-id deduplication.
 */
const REVERSE_QUALIFIERS_V1: readonly string[] = freeze([
  'less', 'reduce', 'decrease', 'lower', 'remove', 'without',
]);

/** Terms whose shipped route only exists in the increasing direction. */
const POSITIVE_ONLY_TERMS_V1: readonly string[] = freeze([
  'warm', 'warmth', 'warmer',
  'brighten', 'brighter',
  'sharpen', 'sharper', 'sharpness', 'unsharp',
  'vignette', 'punchy', 'punchier',
]);

/**
 * Whole-document scope veto. Matches or exceeds the deny-only vocabulary the
 * execution policy already uses for regional prose. This module OWNS this
 * list; it exports no authority and alters no policy.
 */
const SPATIAL_DENY_BASE_V1: readonly string[] = freeze([
  'only', 'background', 'foreground', 'logo', 'text', 'subject', 'region',
  'selection', 'watermark', 'face', 'person', 'people', 'object', 'area',
  'corner', 'edge', 'sky', 'skin', 'hair', 'eye', 'teeth', 'layer',
]);

export const AGENT_LOCAL_PLANNER_PRESET_ROUTE_SPATIAL_DENY_V1: readonly string[] = freeze([
  ...new Set([...SPATIAL_DENY_BASE_V1, ...SPATIAL_DENY_BASE_V1.map((term) => `${term}s`)]),
]);

/**
 * Conservative number words. Wider than the builder's own signed-decimal
 * grammar on purpose: text that TRIED to state a magnitude, however it spelled
 * it, must never receive a substitute preset.
 */
const NUMBER_WORDS_V1: readonly string[] = freeze([
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight',
  'nine', 'ten', 'half', 'quarter', 'percent',
]);

/**
 * Numeric notation that is not a whole word: any digit, a percent sign, a
 * fraction bar, or a dangling sign. Digits alone would miss `%` after a word
 * and a bare `-`, and both are attempts at a value.
 */
const NUMERIC_MARKER_V1 = /\p{Nd}|%|[/⁄]|(?:^|[^\p{L}\p{N}])[+\-−]/u;

/**
 * Assignment cues. A parameter label sitting next to one of these is an
 * attempted binding: the operator aimed at a value and missed, so the honest
 * answer is the existing refusal, not a shipped substitute.
 */
const ASSIGNMENT_IMPERATIVES_V1: readonly string[] = freeze(['set', 'change']);

/* ------------------------------------------------------------------ *
 * Pure helpers
 * ------------------------------------------------------------------ */

function words(normalizedGoal: string): readonly string[] {
  return normalizedGoal.match(/[\p{L}\p{N}]+/gu) ?? [];
}

function isNumericWord(word: string): boolean {
  return /\p{Nd}/u.test(word) || NUMBER_WORDS_V1.includes(word);
}

function escapePattern(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

/** Registry camelCase param names as the words the builder reads (stdDev → "std dev"). */
function spacedParamName(name: string): string {
  return name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US');
}

/**
 * True when a parameter label of the matched intent's own registry op sits
 * beside an assignment cue. Labels are read from the live registry definition —
 * exactly the labels the direct builder reads — so a registry rename cannot
 * leave a stale literal behind here, and the check covers every parameter of
 * the op rather than only the ones the chosen preset happens to set.
 */
function attemptsParameterBinding(normalizedGoal: string, intent: AgentLocalPlannerIntentV1): boolean {
  const operation = intent.adjustmentOp ?? intent.effectOp;
  if (operation === undefined) return false;
  const goalWordSet = new Set(words(normalizedGoal));
  const imperative = ASSIGNMENT_IMPERATIVES_V1.some((term) => goalWordSet.has(term));
  for (const spec of getOpDefinition(operation).params) {
    if (spec.kind !== 'slider' && spec.kind !== 'angle') continue;
    const label = escapePattern(spacedParamName(spec.name)).replace(/\s+/gu, '\\s+');
    const mentioned = new RegExp(`(?<![\\p{L}\\p{N}])${label}(?![\\p{L}\\p{N}])`, 'u').test(normalizedGoal);
    if (!mentioned) continue;
    // "set temperature", "change the amount": the imperative binds whatever
    // label follows it, so any mention is an attempt once one is present.
    if (imperative) return true;
    const cue = new RegExp(
      `(?<![\\p{L}\\p{N}])${label}(?![\\p{L}\\p{N}])\\s*(?:(?:is|at|to|of)(?![\\p{L}\\p{N}])|[=:])`,
      'u',
    );
    if (cue.test(normalizedGoal)) return true;
  }
  return false;
}

const refusal = (reason: AgentLocalPlannerPresetRouteRefusalV1): AgentLocalPlannerPresetRouteOutcomeV1 =>
  freeze({ kind: 'refusal' as const, reason });

/**
 * Every word the matched intent's own route family can legitimately spend.
 * Signals of sibling rules count: they are known route vocabulary, and a goal
 * that names two of them is already caught as `conflicting-route` one step
 * earlier. What this set exists to catch is genuinely unknown content
 * ("temperature banana"), which must not vanish into a preset.
 */
function routeVocabulary(intentId: AgentLocalPlannerIntentIdV1): ReadonlySet<string> {
  const vocabulary = new Set<string>();
  for (const entry of AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1) {
    if (entry.intentId !== intentId) continue;
    for (const group of entry.requires) for (const term of group) vocabulary.add(term);
  }
  return vocabulary;
}

/* ------------------------------------------------------------------ *
 * The resolver
 * ------------------------------------------------------------------ */

/**
 * Resolves one uniquely matched intent plus its failed direct build into
 * either a shipped preset reference or a closed refusal. Pure: identical
 * inputs always produce identical outputs, and nothing here reads the
 * document, the run, or the clock.
 *
 * The caller must have already run the normal lexicon, composite, unsafe-term,
 * target, and ambiguity rules — this resolver is reached only for a goal the
 * planner already decided is one bounded, safe, uniquely matched intent.
 */
export function resolveAgentLocalPlannerPresetRouteV1(
  intent: AgentLocalPlannerIntentV1,
  goal: string,
  build: AgentLocalPlannerBuildV1,
): AgentLocalPlannerPresetRouteOutcomeV1 {
  // 2. Only a value-less `incomplete-command`. `no-op`, `target-unavailable`,
  //    and every successful build keep their existing behaviour exactly.
  if (build.ok || build.reason !== 'incomplete-command') return refusal('not-incomplete-command');
  if (typeof goal !== 'string' || goal.length === 0) return refusal('not-incomplete-command');

  const normalized = normalizeAgentLocalPlannerGoalTextV1(goal);
  if (normalized.length === 0) return refusal('not-incomplete-command');
  const goalWords = words(normalized);
  const wordSet = new Set(goalWords);

  // 3. Any numeric attempt at all — well-formed, malformed, partial, or out of
  //    range — vetoes the fallback. This is the guard that stops a rejected
  //    `500` from silently becoming a shipped `0.18`.
  if (NUMERIC_MARKER_V1.test(normalized)) return refusal('numeric-present');
  if (goalWords.some(isNumericWord)) return refusal('numeric-present');

  // 3b. An attempted parameter binding. `temperature is`, `std dev:`, and
  //     `set the amount` all aimed at a value and missed; the honest answer is
  //     the existing refusal, never a shipped substitute.
  if (attemptsParameterBinding(normalized, intent)) return refusal('attempted-binding');

  // 4. Negation. The closed markers the composite matcher already uses.
  if (AGENT_LOCAL_PLANNER_NEGATION_TERMS_V1.some((term) => wordSet.has(term))) return refusal('negated');

  // 6a. Scope. Refused BEFORE any plan exists, so the ADR 0021 waiver can
  //     never make a whole-document preset executable for regional prose.
  if (AGENT_LOCAL_PLANNER_PRESET_ROUTE_SPATIAL_DENY_V1.some((term) => wordSet.has(term))) {
    return refusal('spatial-qualified');
  }

  // 5. A reverse qualifier governing a positive-only term. Same-id
  //    deduplication must not be able to hide "warmer but less warm".
  if (
    REVERSE_QUALIFIERS_V1.some((term) => wordSet.has(term))
    && POSITIVE_ONLY_TERMS_V1.some((term) => wordSet.has(term))
  ) {
    return refusal('reverse-qualified');
  }

  // 7. Exactly one distinct preset id across every matching rule.
  const matched = AGENT_LOCAL_PLANNER_PRESET_ROUTES_V1.filter((entry) =>
    entry.intentId === intent.id
    && entry.requires.every((group) => group.some((term) => wordSet.has(term)))
    && !entry.excludes.some((term) => wordSet.has(term)));
  if (matched.length === 0) return refusal('no-route');
  const presetIds = new Set(matched.map((entry) => entry.presetId));
  if (presetIds.size !== 1) return refusal('conflicting-route');
  const presetId = matched[0]!.presetId;

  // 6b. Closed sentence grammar. Unknown content residue refuses instead of
  //     disappearing into a preset the operator never described.
  const vocabulary = routeVocabulary(intent.id);
  const residue = goalWords.filter((word) =>
    !vocabulary.has(word)
    && !intent.terms.includes(word)
    && !AGENT_LOCAL_PLANNER_PRESET_ROUTE_FILLER_V1.includes(word));
  if (residue.length > 0) return refusal('unknown-residue');

  const preset = AGENT_PLAN_PRESETS_V1[presetId];

  // 8. Family check. Table or preset drift fails closed rather than smuggling
  //    a preset onto an operation it was never audited for.
  if (preset.targetKind !== 'document') return refusal('preset-mismatch');
  if (preset.tool === 'gimpshop.set_layer_properties') return refusal('preset-mismatch');
  if (preset.tool !== intent.tool) return refusal('preset-mismatch');
  const intentOperation = intent.adjustmentOp ?? intent.effectOp;
  if (preset.operation === undefined || preset.operation !== intentOperation) return refusal('preset-mismatch');

  return freeze({
    kind: 'preset' as const,
    intentId: intent.id,
    presetId,
    act: freeze({
      tool: preset.tool as AgentLocalPlannerToolV1,
      args: freeze(Object.assign(Object.create(null), {
        action: 'add' as const,
        target: 'document' as const,
        op: preset.operation,
        params: preset.params,
      }) as Record<string, unknown>),
    }),
    expectationTemplate: preset.expectationTemplate,
  });
}
