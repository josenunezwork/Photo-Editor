/**
 * ADR 0034: preset plan-step admission for the run workspace.
 *
 * Pure functions only — no React, no store access, no side effects, no
 * clock. Given a plan step that references a shipped preset id, this module
 * either returns the fully-resolved step in exactly the shapes the ADR 0021
 * channel and the plan card consume, or a closed refusal code.
 *
 * Source-neutral by construction, and now by use. ADR 0034's accepted prose
 * was written for provider plans, but nothing here has ever been source-gated:
 * `admitAgentPresetPlanStepsV1` reads only the steps and the goal, and the
 * workspace applies it to EVERY proposed plan. Since the ADR 0034 amendment of
 * 2026-09-03 the keyless local planner also emits `presetId` — for one
 * enumerated direction-only case — and it reaches exactly this admission,
 * unchanged and unrelaxed. Do not reintroduce a "provider" qualifier here: it
 * would describe a gate this module does not have. Resolution happens strictly against the closed
 * `AGENT_PLAN_PRESETS_V1` table: unknown ids refuse, mismatched
 * tool/operation/target refuse, and nothing here executes, approves, or
 * journals anything. The caller (the workspace's plan-proposal branch) treats
 * a refusal exactly like any other plan-admission refusal.
 *
 * Identity contract: for a given preset id, every successful admission
 * returns the SAME frozen resolution object (`Object.is`-stable across
 * calls). The workspace may therefore hold the resolution alongside the
 * approved plan state and later use `agentPresetPlanActMatchesV1` to hold a
 * preset-born step's act to the exact values the operator saw on the card —
 * a deviation is ADR 0013 plan drift (teardown to review-every-change),
 * never execution under the preset's name.
 */

import {
  AGENT_PLAN_PRESET_ID_PATTERN_V1,
  AGENT_PLAN_PRESET_IDS_V1,
  AGENT_PLAN_PRESETS_V1,
  type AgentPlanPresetIdV1,
  type AgentPlanPresetV1,
} from '@/lib/automation/agent/plan/agentPlanPresets';
import {
  tearDownAgentRunPlanV1,
  type AgentRunPlanEvaluationV1,
  type AgentRunPlanStateV1,
} from '@/lib/automation/agent/run/agentRunPlan';
import type { AgentPlanStepV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  AGENT_PROPOSAL_STRENGTH_MAX_PERMILLE_V1,
  AGENT_PROPOSAL_STRENGTH_MIN_PERMILLE_V1,
  isAgentProposalStrengthReleaseV1,
} from '@/lib/automation/agent/trust/agentProposalStrengthRelease';

const freeze = <T,>(value: T): T => Object.freeze(value);

/**
 * Closed refusal vocabulary (ADR 0034). Exhaustive by construction: the type
 * is derived from this list, admission can return no other code, and the test
 * suite produces every member.
 */
export const AGENT_PRESET_PLAN_REFUSAL_CODES_V1 = freeze([
  'preset-id-malformed',
  'unknown-preset',
  'preset-tool-mismatch',
  'preset-operation-mismatch',
  'preset-target-mismatch',
  'goal-malformed',
] as const);

export type AgentPresetPlanRefusalCodeV1 = typeof AGENT_PRESET_PLAN_REFUSAL_CODES_V1[number];

/** One rendered value row for the plan card: local copy only, never model text. */
export interface AgentPresetPlanDisplayValueV1 {
  readonly name: string;
  readonly value: string;
}

export interface AgentPresetPlanResolutionV1 {
  readonly presetId: AgentPlanPresetIdV1;
  /**
   * The exact `AgentPlanStepV1` shape the ADR 0021 channel expects —
   * `{ tool, targetKind }` with `operation` present only where the tool's
   * closed vocabulary is non-empty, matching how the workspace builds
   * `approvedPlanStep` for local-planner plans. Feed this to
   * `admitAgentRunPlanV1` in place of the preset-bearing wire step.
   */
  readonly planStep: AgentPlanStepV1;
  /**
   * The concrete act this preset resolves to: the closed tool plus the
   * fully-parametrized args in the same shape the local planner's act
   * builders emit (`{ action: 'add', target: 'document', op, params }` for
   * the two add-shaped tools). For `gimpshop.set_layer_properties` the args
   * deliberately carry NO `layer` key — see `actArgsNeedActiveLayer`.
   */
  readonly act: Readonly<{ tool: AgentPlanPresetV1['tool']; args: Readonly<Record<string, unknown>> }>;
  /**
   * True only for `gimpshop.set_layer_properties` presets: the act-time call
   * must additionally name the OBSERVED active-layer handle, which is
   * run-time observation state and never a shipped constant.
   */
  readonly actArgsNeedActiveLayer: boolean;
  /** Plan-card copy: the preset's label plus one row per concrete value. */
  readonly display: Readonly<{ label: string; values: readonly AgentPresetPlanDisplayValueV1[] }>;
  /** The preset's closed `{metric, sign}` expectation template, verbatim. */
  readonly expectationTemplate: AgentPlanPresetV1['expectationTemplate'];
}

export type AgentPresetPlanAdmissionV1 =
  | Readonly<{ ok: true; resolution: AgentPresetPlanResolutionV1 }>
  | Readonly<{ ok: false; code: AgentPresetPlanRefusalCodeV1 }>;

function refuse(code: AgentPresetPlanRefusalCodeV1): AgentPresetPlanAdmissionV1 {
  return freeze({ ok: false as const, code });
}

/* ------------------------------------------------------------------ *
 * Input reading (accessor-safe, own data properties only)
 * ------------------------------------------------------------------ */

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value) as unknown;
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

function ownValue(record: Record<string, unknown> | null, key: string): unknown {
  if (!record || !Object.prototype.hasOwnProperty.call(record, key)) return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && Object.prototype.hasOwnProperty.call(descriptor, 'value') && descriptor.enumerable
    ? descriptor.value
    : undefined;
}

/**
 * Structural goal guards, mirroring the local planner lexicon's own goal
 * gate (length bound and control/bidi/zero-width rejection). The ADR 0021
 * proof relief itself requires a live operator goal, so admission requires
 * one too; the policy-side positive-goal and drift machinery stay in force
 * downstream and are not re-implemented here.
 */
const MAX_GOAL_LENGTH = 2_000;
const FORBIDDEN_GOAL_TEXT = /[\u0000-\u001f\u007f-\u009f\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u;

function goalIsWellFormed(goal: unknown): goal is string {
  return typeof goal === 'string'
    && goal.trim().length > 0
    && goal.length <= MAX_GOAL_LENGTH
    && !FORBIDDEN_GOAL_TEXT.test(goal);
}

/* ------------------------------------------------------------------ *
 * Precomputed resolutions (Object.is-stable across calls)
 * ------------------------------------------------------------------ */

/** Registry camelCase param names as operator-facing words (stdDev → "std dev"). */
function displayName(name: string): string {
  if (name === 'opacityBps') return 'opacity';
  if (name === 'blendMode') return 'blend mode';
  return name.replace(/([a-z])([A-Z])/gu, '$1 $2').toLocaleLowerCase('en-US');
}

function displayValue(name: string, value: number | boolean | string): string {
  if (name === 'opacityBps' && typeof value === 'number') return `${value / 100}%`;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  return String(value);
}

function buildResolution(preset: AgentPlanPresetV1): AgentPresetPlanResolutionV1 {
  const planStep: AgentPlanStepV1 = freeze({
    tool: preset.tool,
    targetKind: preset.targetKind,
    ...(preset.operation === undefined ? {} : { operation: preset.operation }),
  });
  const needsHandle = preset.tool === 'gimpshop.set_layer_properties';
  // The two add-shaped tools take the exact arg shape the local planner's
  // act builders emit; layer-property presets are the property record whose
  // `layer` handle is appended by the run loop from the live observation.
  const args: Readonly<Record<string, unknown>> = needsHandle
    ? preset.params
    : freeze(Object.assign(Object.create(null), {
        action: 'add' as const,
        target: 'document' as const,
        op: preset.operation,
        params: preset.params,
      }) as Record<string, unknown>);
  return freeze({
    presetId: preset.id,
    planStep,
    act: freeze({ tool: preset.tool, args }),
    actArgsNeedActiveLayer: needsHandle,
    display: freeze({
      label: preset.label,
      values: freeze(Object.keys(preset.params).map((name) => freeze({
        name: displayName(name),
        value: displayValue(name, preset.params[name] as number | boolean | string),
      }))),
    }),
    expectationTemplate: preset.expectationTemplate,
  });
}

const RESOLUTIONS: Readonly<Record<AgentPlanPresetIdV1, AgentPresetPlanResolutionV1>> = freeze(
  Object.fromEntries(
    AGENT_PLAN_PRESET_IDS_V1.map((id) => [id, buildResolution(AGENT_PLAN_PRESETS_V1[id])]),
  ) as Record<AgentPlanPresetIdV1, AgentPresetPlanResolutionV1>,
);

/* ------------------------------------------------------------------ *
 * Admission
 * ------------------------------------------------------------------ */

/**
 * Admits one proposed plan step that carries `presetId`, from any run source.
 * The step's
 * own `tool` / `operation` / `targetKind` must equal the preset's — a preset
 * can never be smuggled onto a different operation than the one it was
 * audited for — and a well-formed operator goal must exist for the run.
 * Success returns the shared frozen resolution for that preset id.
 */
export function admitAgentPresetPlanStepV1(step: unknown, goal: unknown): AgentPresetPlanAdmissionV1 {
  if (!goalIsWellFormed(goal)) return refuse('goal-malformed');
  const record = plainRecord(step);
  const presetId = ownValue(record, 'presetId');
  if (typeof presetId !== 'string' || !AGENT_PLAN_PRESET_ID_PATTERN_V1.test(presetId)) {
    return refuse('preset-id-malformed');
  }
  if (!AGENT_PLAN_PRESET_IDS_V1.includes(presetId as AgentPlanPresetIdV1)) return refuse('unknown-preset');
  const resolution = RESOLUTIONS[presetId as AgentPlanPresetIdV1];
  const tool = ownValue(record, 'tool');
  if (tool !== resolution.planStep.tool) return refuse('preset-tool-mismatch');
  const operation = ownValue(record, 'operation');
  if (operation !== resolution.planStep.operation) return refuse('preset-operation-mismatch');
  const targetKind = ownValue(record, 'targetKind');
  if (targetKind !== resolution.planStep.targetKind) return refuse('preset-target-mismatch');
  return freeze({ ok: true as const, resolution });
}

export type AgentPresetPlanStepsAdmissionV1 =
  | Readonly<{
      ok: true;
      /**
       * Index-aligned with the input: preset-bearing steps replaced by their
       * canonical `AgentPlanStepV1` shape, every other entry passed through
       * untouched (`Object.is`-identical), so a preset-free plan admits
       * byte-identically to today.
       */
      steps: readonly unknown[];
      /** Index-aligned resolutions; null for steps that named no preset. */
      resolutions: readonly (AgentPresetPlanResolutionV1 | null)[];
    }>
  | Readonly<{ ok: false; code: AgentPresetPlanRefusalCodeV1; stepIndex: number }>;

/**
 * The workspace-facing batch form: maps a proposal's steps ahead of
 * `admitAgentRunPlanV1`. Fail-closed per preset step — the first refusal
 * refuses the whole plan with its step index — and inert for plans that name
 * no preset at all. Deliberately source-independent: a locally routed plan and
 * a provider plan naming the same id resolve to the identical frozen
 * resolution, so the card shows the same values and the act is held to them
 * the same way.
 */
export function admitAgentPresetPlanStepsV1(steps: readonly unknown[], goal: unknown): AgentPresetPlanStepsAdmissionV1 {
  const mapped: unknown[] = [];
  const resolutions: (AgentPresetPlanResolutionV1 | null)[] = [];
  for (let index = 0; index < steps.length; index += 1) {
    const step = steps[index];
    const record = plainRecord(step);
    if (!record || ownValue(record, 'presetId') === undefined) {
      mapped.push(step);
      resolutions.push(null);
      continue;
    }
    const admission = admitAgentPresetPlanStepV1(step, goal);
    if (!admission.ok) return freeze({ ok: false as const, code: admission.code, stepIndex: index });
    mapped.push(admission.resolution.planStep);
    resolutions.push(admission.resolution);
  }
  return freeze({ ok: true as const, steps: freeze(mapped), resolutions: freeze(resolutions) });
}

/* ------------------------------------------------------------------ *
 * Displayed-values act pinning
 * ------------------------------------------------------------------ */

function paramsMatch(expected: Readonly<Record<string, unknown>>, actual: unknown): boolean {
  const record = plainRecord(actual);
  if (!record) return false;
  const expectedKeys = Object.keys(expected);
  const actualKeys = Object.keys(record);
  if (actualKeys.length !== expectedKeys.length) return false;
  for (const key of expectedKeys) {
    if (!Object.is(ownValue(record, key), expected[key])) return false;
  }
  return true;
}

/**
 * True only when a proposed act is EXACTLY the preset the operator approved:
 * same tool, same closed shape, every displayed value byte-equal, no extra
 * keys, and (for layer presets) the `layer` handle equal to the observed
 * active layer. The workspace treats a preset-born step whose act fails this
 * check as ADR 0013 plan drift — reviewed now, never executed under the
 * preset's name. Pure and deny-by-default: unreadable input is `false`.
 */
export function agentPresetPlanActMatchesV1(
  resolution: AgentPresetPlanResolutionV1,
  tool: unknown,
  args: unknown,
  activeLayerHandle: string | null,
): boolean {
  if (tool !== resolution.act.tool) return false;
  const record = plainRecord(args);
  if (!record) return false;
  if (resolution.actArgsNeedActiveLayer) {
    if (typeof activeLayerHandle !== 'string' || activeLayerHandle.length === 0) return false;
    const expectedKeys = Object.keys(resolution.act.args);
    if (Object.keys(record).length !== expectedKeys.length + 1) return false;
    if (ownValue(record, 'layer') !== activeLayerHandle) return false;
    for (const key of expectedKeys) {
      if (!Object.is(ownValue(record, key), resolution.act.args[key])) return false;
    }
    return true;
  }
  const expected = resolution.act.args;
  const keys = Object.keys(record);
  if (keys.length !== Object.keys(expected).length) return false;
  if (ownValue(record, 'action') !== expected.action) return false;
  if (ownValue(record, 'target') !== expected.target) return false;
  if (ownValue(record, 'op') !== expected.op) return false;
  return paramsMatch(expected.params as Readonly<Record<string, unknown>>, ownValue(record, 'params'));
}

/**
 * ADR 0034 §Decision 4 (the recommended tighten): holds a cursor advance to
 * the displayed preset values. Where `evaluateAgentRunPlanProposalV1` matched
 * the pending step by `tool · operation · target` and advanced the cursor, a
 * preset-born step must ALSO byte-match the act the operator saw on the card
 * (`agentPresetPlanActMatchesV1`). A deviation returns the exact ADR 0013
 * plan-departure evaluation — `plan-drift` teardown, review-now — the same
 * closed code, timeline entry, and journal silence the existing departure
 * path already has; no new vocabulary. Pure and inert everywhere else: a
 * non-advancing evaluation, a preset-free step (null resolution), or a
 * matching act returns the input evaluation `Object.is`-unchanged, which is
 * how the caller detects that plan relief must also be withdrawn.
 */
export function pinAgentPresetPlanEvaluationV1(
  evaluation: AgentRunPlanEvaluationV1,
  livePlan: AgentRunPlanStateV1 | null,
  resolutions: readonly (AgentPresetPlanResolutionV1 | null)[],
  tool: unknown,
  args: unknown,
  activeLayerHandle: string | null,
): AgentRunPlanEvaluationV1 {
  if (!livePlan) return evaluation;
  if (evaluation.outcome !== 'plan-step-matched' && evaluation.outcome !== 'plan-completed') {
    return evaluation;
  }
  // `livePlan.cursor` is the pre-advance cursor: the index of the step this
  // proposal just matched, which is the index the resolutions align to.
  const resolution = resolutions[livePlan.cursor] ?? null;
  if (resolution === null) return evaluation;
  if (agentPresetPlanActMatchesV1(resolution, tool, args, activeLayerHandle)) return evaluation;
  return freeze({
    outcome: 'plan-torn-down' as const,
    timing: 'review-now' as const,
    state: tearDownAgentRunPlanV1(livePlan, 'plan-drift'),
    teardownCode: 'plan-drift' as const,
  });
}

/* ------------------------------------------------------------------ *
 * CR3c — released-strength admission (ADR 0034 second amendment)
 * ------------------------------------------------------------------ */

/**
 * One magnitude the operator released on the plan card, offered in place of a
 * step's shipped preset values.
 *
 * `release` must be a token this build's release module actually minted — a
 * structurally identical object it has never seen is not a token, so a caller
 * cannot hand-write one. The token is the authority; `args` and
 * `strengthPermille` are only what it is being asked to describe, and both are
 * re-checked against it here.
 */
export interface AgentPresetPlanReleasedActV1 {
  /** The one-use `AgentProposalStrengthReleaseV1`. Never consumed here. */
  readonly release: unknown;
  /** The released act args, exactly as the family parser re-validated them. */
  readonly args: unknown;
  readonly strengthPermille: number;
}

/** Every value of a released act must be the preset's, or a finite number. */
function releasedParamsShapeMatches(
  expected: Readonly<Record<string, unknown>>,
  actual: Record<string, unknown>,
): boolean {
  const expectedKeys = Object.keys(expected);
  if (Object.keys(actual).length !== expectedKeys.length) return false;
  for (const key of expectedKeys) {
    const before = expected[key];
    const after = ownValue(actual, key);
    if (Object.is(before, after)) continue;
    // Only a magnitude may move. A changed enum, boolean, or string is a
    // different edit wearing the preset's name, and the token's own
    // magnitude-purity check would already have refused it at mint.
    if (typeof before !== 'number' || typeof after !== 'number') return false;
    if (!Number.isFinite(after)) return false;
  }
  return true;
}

/**
 * ADR 0034 second amendment: **the rail's exact-value readout supersedes the
 * plan card's displayed preset values**, and the released values are what the
 * card re-displays before commit. So the exact-values check this module
 * performs must compare against those released values — otherwise the operator
 * approves one set of numbers and a different set executes.
 *
 * Returns a resolution identical to the shipped one in every way that carries
 * authority — same preset id, same `planStep`, same tool, same closed arg
 * shape, same expectation template — with only the scalable numbers and the
 * displayed rows replaced. `null` (refuse, never guess) when the release is not
 * a minted token, is not bound to a proposed plan step, disagrees with the
 * strength it claims, or would change anything but a magnitude. A layer-property
 * preset refuses outright: its act needs the observed active-layer handle, and
 * the plan seat never stages one.
 *
 * Pure, and it grants nothing: the token still has to be validated and consumed
 * by the run loop, and the executor, checkpoint, witness, and History entry are
 * all still ahead.
 */
export function agentPresetPlanReleasedResolutionV1(
  resolution: AgentPresetPlanResolutionV1,
  released: AgentPresetPlanReleasedActV1,
): AgentPresetPlanResolutionV1 | null {
  if (!isAgentProposalStrengthReleaseV1(released.release)) return null;
  const token = released.release;
  if (token.authority.kind !== 'proposed-plan-step') return null;
  if (resolution.actArgsNeedActiveLayer) return null;
  const permille = released.strengthPermille;
  if (typeof permille !== 'number' || !Number.isSafeInteger(permille)) return null;
  if (permille < AGENT_PROPOSAL_STRENGTH_MIN_PERMILLE_V1) return null;
  if (permille > AGENT_PROPOSAL_STRENGTH_MAX_PERMILLE_V1) return null;
  if (token.strengthPermille !== permille) return null;
  // The token's sealed step is the plan's own frozen step object, so it can
  // only be compared structurally here; the run loop separately proves it is
  // the exact object at the live cursor.
  const step = token.authority.step;
  if (step.tool !== resolution.planStep.tool) return null;
  if (step.targetKind !== resolution.planStep.targetKind) return null;
  if (step.operation !== resolution.planStep.operation) return null;
  const record = plainRecord(released.args);
  if (!record) return null;
  const expected = resolution.act.args;
  if (Object.keys(record).length !== Object.keys(expected).length) return null;
  if (!Object.is(ownValue(record, 'action'), expected.action)) return null;
  if (!Object.is(ownValue(record, 'target'), expected.target)) return null;
  if (!Object.is(ownValue(record, 'op'), expected.op)) return null;
  const params = plainRecord(ownValue(record, 'params'));
  if (!params) return null;
  const expectedParams = expected.params as Readonly<Record<string, unknown>>;
  if (!releasedParamsShapeMatches(expectedParams, params)) return null;
  return freeze({
    presetId: resolution.presetId,
    planStep: resolution.planStep,
    act: freeze({ tool: resolution.act.tool, args: freeze({ ...record }) }),
    actArgsNeedActiveLayer: false,
    display: freeze({
      label: resolution.display.label,
      values: freeze(Object.keys(expectedParams).map((name) => freeze({
        name: displayName(name),
        value: displayValue(name, ownValue(params, name) as number | boolean | string),
      }))),
    }),
    expectationTemplate: resolution.expectationTemplate,
  });
}
