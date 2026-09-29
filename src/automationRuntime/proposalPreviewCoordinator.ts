/**
 * Preview-before-apply for validated agent proposals.
 *
 * Renders one bounded, uncommitted capture of what applying a proposal WOULD
 * look like, generalizing the transient-preview discipline of
 * `parameterCandidateCoordinator`: the proposal is applied only inside a
 * disposable Canvas-owned document/history branch (`withRevertedDocumentState`)
 * whose transient revision never survives the branch. No document revision is
 * published, no history entry remains, and no checkpoint or witness is minted —
 * the executor receipt produced inside the branch is deliberately discarded and
 * `onExactPublication` observers are never wired up.
 *
 * A preview grants no authority and is impossible to confuse with execution:
 * the closed non-destructive families only (effect params, adjustment params,
 * layer opacity/blend mode) are previewable; destructive families (raster ops,
 * flips), selection, spatial, and export proposals are rejected with a closed
 * reason code before any branch or gate work. The success outcome carries the
 * literal `committed: false` and never a receipt, revision-after, or any
 * mutation-authority unit.
 */
import { useEditorStore } from '@/state/editorStore';
import { getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import { clampNumber } from '@/lib/mathUtils';
import {
  executeAgentAddAdjustmentV1,
  type AgentAdjustmentExecutionCode,
  type AgentAdjustmentExecutionResultV1,
} from '@/lib/automation/agent/layer/agentAdjustmentExecution';
import { parseAgentAddAdjustmentV1, type AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import {
  executeAgentManageEffectV1,
  type AgentEffectExecutionCodeV1,
  type AgentEffectExecutionResultV1,
} from '@/lib/automation/agent/layer/agentEffectExecution';
import { parseAgentManageEffectV1, type AgentEffectParamV1, type AgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import {
  executeAgentSetLayerPropertiesV1,
  type AgentLayerExecutionCode,
  type AgentLayerExecutionResultV1,
} from '@/lib/automation/agent/layer/agentLayerExecution';
import { parseAgentSetLayerPropertiesV1, type AgentSetLayerPropertiesV1 } from '@/lib/automation/agent/agentDocumentGraph';
import type { AutomationCanvasActions } from '@/lib/automation/agent/canvasPort';
import { canonicalStableJson, type CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { sha256Text, type Sha256Hex } from '@/lib/automation/core/digest';
import type { AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import type { Document } from '@/model/Document';
import {
  PROPOSAL_PREVIEWABLE_FAMILIES,
  type ProposalPreviewableFamilyV1,
  type ProposalPreviewableRequestV1,
} from '@/lib/automation/agent/review/agentProposalPreviewDocument';

/** One preview capture may not exceed this encoded byte budget. */
export const PROPOSAL_PREVIEW_MAX_BYTES = 350_000;
export const PROPOSAL_PREVIEW_MAX_EDGE = 512;
export const PROPOSAL_PREVIEW_MIN_EDGE = 64;
/** One comparison retains at most three bounded local captures. */
export const PROPOSAL_STRENGTH_VARIANT_MAX_TOTAL_BYTES = 1_000_000;

/**
 * The closed non-destructive proposal families a preview may render, re-exported
 * from the UI-neutral review contract so the pure derivation mapper never has to
 * import this runtime coordinator to learn what is previewable.
 */
export {
  PROPOSAL_PREVIEWABLE_FAMILIES,
  type ProposalPreviewableFamilyV1,
  type ProposalPreviewableRequestV1,
} from '@/lib/automation/agent/review/agentProposalPreviewDocument';

/**
 * Closed list of families a preview must refuse: destructive raster work
 * (including flips), spatial/selection scope changes, and export authority.
 */
export const PROPOSAL_PREVIEW_REJECTED_FAMILIES = [
  'raster-transform',
  'photo-action',
  'local-tool',
  'layer-transform',
  'canvas-resize',
  'place-document',
  'selection',
  'spatial-region',
  'export',
] as const;
export type ProposalPreviewRejectedFamilyV1 = typeof PROPOSAL_PREVIEW_REJECTED_FAMILIES[number];

/**
 * The previewable union plus this coordinator's nine refusal-only variants. The
 * split keeps the pure mapper structurally unable to accept a request family it
 * must refuse.
 */
export type AgentProposalPreviewRequestV1 =
  | ProposalPreviewableRequestV1
  | Readonly<{ family: ProposalPreviewRejectedFamilyV1 }>;

export interface ProposalPreviewImageV1 {
  readonly bytes: Uint8Array;
  readonly byteLength: number;
  readonly height: number;
  readonly mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  readonly width: number;
}

/** Closed executor rejection detail; never `committed` and never `cancelled`. */
export type ProposalPreviewExecutionDetailV1 = Exclude<
  AgentEffectExecutionCodeV1 | AgentAdjustmentExecutionCode | AgentLayerExecutionCode,
  'committed' | 'cancelled'
>;

export type ProposalPreviewOutcomeV1 =
  | Readonly<{
      code: 'previewed';
      /** A preview is never an execution: this is a literal, load-bearing `false`. */
      committed: false;
      family: ProposalPreviewableFamilyV1;
      preview: ProposalPreviewImageV1;
      /** The revision the preview was rendered against (the still-current one). */
      sourceRevision: number;
    }>
  | Readonly<{ code: 'family-not-previewable'; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: 'unknown-family' }>
  | Readonly<{ code: 'invalid-proposal' }>
  | Readonly<{ code: 'document-missing' }>
  | Readonly<{ code: 'branch-unavailable' }>
  | Readonly<{ code: 'witness-unavailable' }>
  | Readonly<{ code: 'proposal-not-applicable'; detail: ProposalPreviewExecutionDetailV1 }>
  | Readonly<{ code: 'capture-unavailable' }>
  | Readonly<{ code: 'document-changed' }>
  | Readonly<{ code: 'restore-mismatch' }>
  | Readonly<{ code: 'cancelled' }>;

export interface ProposalPreviewCoordinatorRuntime {
  readonly actions: Pick<AutomationCanvasActions, 'snapshotComposite' | 'withRevertedDocumentState'>;
  /** A monotonically-changing host/session generation; document revision alone is not an ABA fence. */
  readonly readGeneration: () => number;
  /**
   * Execution gate handed to the family executor for its one transient branch
   * commit. Defaults to the shared browser gate inside the executors.
   */
  readonly gate?: AutomationExecutionGate;
}

export interface ProposalPreviewRequestOptions {
  readonly signal?: AbortSignal;
}

export interface ProposalPreviewCoordinator {
  /** Queued FIFO; at most one preview branch is ever live at a time. */
  readonly requestPreview: (
    request: AgentProposalPreviewRequestV1,
    options?: ProposalPreviewRequestOptions,
  ) => Promise<ProposalPreviewOutcomeV1>;
  /**
   * Derives bounded strength variants and previews each sequentially through
   * the same disposable-branch path. Every variant restores before the next
   * begins; the result carries only uncommitted captures plus concrete
   * proposals the caller must still take through the normal approve/execute flow.
   */
  readonly requestStrengthVariantPreviews: (
    request: AgentProposalPreviewRequestV1,
    options?: ProposalPreviewRequestOptions,
  ) => Promise<ProposalStrengthVariantPreviewOutcomeV1>;
  /**
   * Consumes one exact member of the still-live in-memory comparison set.
   * This only returns a concrete proposal for the caller's ordinary review;
   * it never executes or grants anything.
   */
  readonly selectStrengthVariant: (
    comparison: ProposalStrengthVariantPreviewedV1,
    variant: ProposalStrengthVariantEntryV1,
  ) => ProposalStrengthVariantSelectionOutcomeV1;
  /** Revokes a comparison set without selecting anything. */
  readonly discardStrengthVariants: (
    comparison: ProposalStrengthVariantPreviewedV1,
  ) => void;
  /** Teardown-safe: cancels the live preview cooperatively and drains the queue. */
  readonly dispose: () => void;
}

const PREVIEWABLE = new Set<string>(PROPOSAL_PREVIEWABLE_FAMILIES);
const REJECTED = new Set<string>(PROPOSAL_PREVIEW_REJECTED_FAMILIES);

function frozen<T extends object>(value: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>;
}

const CANCELLED: Readonly<{ code: 'cancelled' }> = frozen({ code: 'cancelled' as const });

function imageMimeType(value: string): 'image/jpeg' | 'image/png' | 'image/webp' | null {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp' ? value : null;
}

function requestFamily(request: unknown): string | null {
  try {
    if (!request || typeof request !== 'object' || Array.isArray(request)) return null;
    const descriptor = Object.getOwnPropertyDescriptor(request, 'family');
    return descriptor && 'value' in descriptor && typeof descriptor.value === 'string' ? descriptor.value : null;
  } catch {
    return null;
  }
}

type PreviewableRequest = ProposalPreviewableRequestV1;

type PreviewRequestClassification =
  | Readonly<{ code: 'previewable'; request: PreviewableRequest }>
  | Readonly<{ code: 'family-not-previewable'; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: 'unknown-family' }>;

/**
 * The one place that decides previewability: closed family membership plus the
 * narrowing cast. Non-previewable classifications are the exact frozen outcome
 * objects both preview entry points return.
 */
function classifyPreviewRequest(request: AgentProposalPreviewRequestV1): PreviewRequestClassification {
  const family = requestFamily(request);
  if (family !== null && PREVIEWABLE.has(family)) {
    return { code: 'previewable', request: request as PreviewableRequest };
  }
  if (family !== null && REJECTED.has(family)) {
    return frozen({ code: 'family-not-previewable' as const, family: family as ProposalPreviewRejectedFamilyV1 });
  }
  return frozen({ code: 'unknown-family' as const });
}

/** Bounded uncommitted preview bytes → local data URL (no object-URL lifecycle). */
export function previewImageDataUrl(image: ProposalPreviewImageV1): string {
  let binary = '';
  const bytes = image.bytes;
  const chunk = 0x8000;
  for (let index = 0; index < bytes.length; index += chunk) {
    binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
  }
  return `data:${image.mimeType};base64,${btoa(binary)}`;
}

// ---------------------------------------------------------------------------
// Strength variants (D2)
// ---------------------------------------------------------------------------

/**
 * The closed strength scales, in percent of the proposed delta. A delta is
 * always measured against the registry-neutral baseline (a parameter's
 * registry default, or fully-opaque `10_000` bps), so every scaled value stays
 * strictly inside the already-validated parameter range after clamping.
 */
export const PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT = [50, 100, 150] as const;
export type ProposalStrengthVariantScalePercentV1 = typeof PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT[number];

/** Domain for canonical variant fingerprints (stable, NUL-free ASCII). */
export const PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN = 'gimpshop.proposal-strength-variant.v1';

// --- V2: caller-supplied per-mille scaling (CR3) -------------------------

/**
 * The continuous strength vocabulary, in per mille of the proposed delta. It
 * replaces nothing: the fixed percent tuple above stays as the deprecated
 * compatibility unit for the shipped Compare Options path until every fallback
 * caller has moved. `1_000` per mille IS the proposed value; `0` is the
 * operation registry's NEUTRAL baseline (fully opaque for opacity), never an
 * unscaled numeric zero and never a promise to restore the current document.
 */
export const PROPOSAL_STRENGTH_MIN_PERMILLE_V2 = 0;
export const PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2 = 1_000;
export const PROPOSAL_STRENGTH_MAX_PERMILLE_V2 = 2_000;
/** A caller may ask for at most this many positions in one pure derivation. */
export const PROPOSAL_STRENGTH_MAX_REQUESTED_VARIANTS_V2 = 3;

/**
 * A distinct domain from V1's: a V2 fingerprint covers the canonical JSON of
 * the RE-PARSED concrete proposal, while V1 hashes the pre-parse draft. Two
 * different statements about a proposal must never collide into one digest.
 */
export const PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2 = 'gimpshop.proposal-strength-variant.v2';

/** The bounded, exact, uncoerced scale list a V2 caller supplies. */
export type ProposalStrengthScaleRequestV2 = Readonly<{
  /** 1–3 exact safe integers, each 0…2000 inclusive; dense, no extra keys. */
  readonly strengthsPermille: readonly number[];
}>;

const VARIANT_CANONICAL_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 8,
  maxNodes: 256,
  maxStringCodeUnits: 8_192,
  maxUtf8Bytes: 32_768,
});

/**
 * One derived, re-validated strength variant. Selecting a variant only hands
 * this concrete proposal object back to the caller — it grants nothing and
 * applies nothing; the proposal must still pass through the normal
 * approve/execute flow with all of its checks.
 */
export interface ProposalStrengthVariantV1 {
  readonly scalePercent: ProposalStrengthVariantScalePercentV1;
  readonly family: ProposalPreviewableFamilyV1;
  /** Exact locally derived values that differ across the rendered options. */
  readonly exactValues: readonly ProposalStrengthVariantExactValueV1[];
  /** SHA-256 over the canonical `{ family, proposal }` JSON; distinct per concrete variant. */
  readonly fingerprint: Sha256Hex;
  /** The concrete modified proposal, re-validated through the same closed family parser. */
  readonly proposal: unknown;
  /** A ready-to-preview request carrying the source request's bindings and `proposal` above. */
  readonly request: ProposalPreviewableRequestV1;
}

export interface ProposalStrengthVariantEntryV1 extends ProposalStrengthVariantV1 {
  /** A variant preview is never an execution: literal, load-bearing `false`. */
  readonly committed: false;
  readonly preview: ProposalPreviewImageV1;
  readonly sourceRevision: number;
}

/**
 * The continuous form of the same derived variant. It is an ADDITIONAL type,
 * not a redefinition of `ProposalStrengthVariantV1`: the fixed-tuple fallback
 * contract (`scalePercent`, and the contact sheet / decision region that read
 * it) keeps compiling untouched.
 */
export interface ProposalStrengthVariantV2 {
  /** Exact requested per mille of the proposed delta; `1_000` is proposed. */
  readonly strengthPermille: number;
  readonly family: ProposalPreviewableFamilyV1;
  /** Exact locally derived values, from the same registry that admitted them. */
  readonly exactValues: readonly ProposalStrengthVariantExactValueV1[];
  /** SHA-256 over the canonical `{ family, proposal }` of the RE-PARSED proposal. */
  readonly fingerprint: Sha256Hex;
  /** The concrete modified proposal, re-validated through the closed family parser. */
  readonly proposal: unknown;
  /** A ready-to-render request carrying the source bindings and `proposal` above. */
  readonly request: ProposalPreviewableRequestV1;
  /**
   * True when every scalable field landed exactly on its registry-neutral
   * baseline. That is a real, previewable, releasable proposal — it is NOT
   * "Original", and it may visibly differ from the current document.
   */
  readonly atNeutralBaseline: boolean;
}

/** Registry-backed display metadata; never model-authored and never executable. */
export interface ProposalStrengthVariantExactValueV1 {
  readonly parameter: string;
  readonly label: string;
  /** Human display unit: opacity is already converted from bps to percent. */
  readonly value: number;
  /** Registry suffix (including any deliberate leading space), or null. */
  readonly suffix: string | null;
}

export type ProposalStrengthVariantDerivationV1 =
  | Readonly<{ code: 'derived'; family: ProposalPreviewableFamilyV1; variants: readonly ProposalStrengthVariantV1[] }>
  | Readonly<{ code: 'family-not-previewable'; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: 'unknown-family' }>
  | Readonly<{ code: 'invalid-proposal' }>
  | Readonly<{ code: 'no-scalable-delta' }>;

/**
 * The V2 outcome adds two closed refusals the fixed tuple never needed: an
 * invalid caller scale list, and a proposal that mixes magnitude with an
 * orthogonal enum/boolean/visibility/blend delta. Every refusal is total —
 * there are no partial results.
 */
export type ProposalStrengthVariantDerivationV2 =
  | Readonly<{ code: 'derived'; family: ProposalPreviewableFamilyV1; variants: readonly ProposalStrengthVariantV2[] }>
  | Readonly<{ code: 'family-not-previewable'; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: 'unknown-family' }>
  | Readonly<{ code: 'invalid-proposal' }>
  | Readonly<{ code: 'invalid-scale-request' }>
  | Readonly<{ code: 'not-magnitude-pure' }>
  | Readonly<{ code: 'no-scalable-delta' }>;

export type ProposalStrengthVariantFailureDetailV1 =
  | Exclude<ProposalPreviewOutcomeV1['code'], 'previewed' | 'cancelled' | 'restore-mismatch'>
  | 'preview-budget-exceeded';

export interface ProposalStrengthVariantPreviewedV1 {
  readonly code: 'strength-variants-previewed';
  /** No variant preview commits anything: literal, load-bearing `false`. */
  readonly committed: false;
  readonly family: ProposalPreviewableFamilyV1;
  readonly sourceRevision: number;
  readonly variants: readonly ProposalStrengthVariantEntryV1[];
}

export type ProposalStrengthVariantPreviewOutcomeV1 =
  | Readonly<ProposalStrengthVariantPreviewedV1>
  | Readonly<{ code: 'family-not-previewable'; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: 'unknown-family' }>
  | Readonly<{ code: 'invalid-proposal' }>
  | Readonly<{ code: 'no-scalable-delta' }>
  | Readonly<{
      code: 'variant-preview-unavailable';
      scalePercent: ProposalStrengthVariantScalePercentV1;
      detail: ProposalStrengthVariantFailureDetailV1;
    }>
  | Readonly<{ code: 'restore-mismatch' }>
  | Readonly<{ code: 'cancelled' }>;

export type ProposalStrengthVariantSelectionOutcomeV1 =
  | Readonly<{
      code: 'selected';
      variant: ProposalStrengthVariantEntryV1;
    }>
  | Readonly<{ code: 'selection-invalid' }>
  | Readonly<{ code: 'selection-stale' }>;

/** Bounded decimal cleanup so scaled slider values stay presentable and stable. */
function roundMicro(value: number): number {
  return Math.round(value * 1e6) / 1e6;
}

function scaleSliderValue(value: number, neutral: number, min: number, max: number, scale: number): number {
  return roundMicro(clampNumber(neutral + (value - neutral) * scale, min, max));
}

/**
 * Scales one optional opacity toward/away from the fully-opaque `10_000` bps
 * baseline. Returns null when the proposal carries no opacity at all.
 */
function applyOpacityScale(
  opacityBps: number | undefined,
  minBps: number,
  scale: number,
): Readonly<{ opacityBps: number; identity: boolean }> | null {
  if (opacityBps === undefined) return null;
  const scaled = Math.round(clampNumber(10_000 + (opacityBps - 10_000) * scale, minBps, 10_000));
  return { opacityBps: scaled, identity: scaled === 10_000 };
}

interface ScaledProposalDraft {
  /** Plain-data proposal for canonicalization and re-parsing. */
  readonly raw: Record<string, unknown>;
  /** True when every scalable field landed exactly on its neutral baseline. */
  readonly identity: boolean;
}

interface ScaledParamsDraft {
  readonly params: Record<string, AgentEffectParamV1>;
  readonly hasScalable: boolean;
  readonly identity: boolean;
}

type RegistryParamSpecs = ReadonlyMap<string, ParamSpec>;

/** One registry lookup per op: every scale then resolves specs by name in O(1). */
function registryParamSpecs(op: AgentManageEffectV1['op'] | AgentAddAdjustmentV1['op']): RegistryParamSpecs {
  return new Map(getOpDefinition(op).params.map((spec) => [spec.name, spec]));
}

/** Scales registry slider/angle params against their registry-default baseline. */
function scaleRegistryParams(
  specs: RegistryParamSpecs,
  source: Readonly<Record<string, AgentEffectParamV1>>,
  scale: number,
): ScaledParamsDraft {
  const params: Record<string, AgentEffectParamV1> = {};
  let hasScalable = false;
  let identity = true;
  for (const [key, value] of Object.entries(source)) {
    const spec = specs.get(key);
    if (
      spec
      && (spec.kind === 'slider' || spec.kind === 'angle')
      && typeof value === 'number'
      && typeof spec.defaultValue === 'number'
    ) {
      hasScalable = true;
      const scaled = scaleSliderValue(value, spec.defaultValue, spec.min, spec.max, scale);
      if (scaled !== spec.defaultValue) identity = false;
      params[key] = scaled;
    } else {
      params[key] = value;
    }
  }
  return { params, hasScalable, identity };
}

function scaleManageEffectProposal(parsed: AgentManageEffectV1, scale: number, specs: RegistryParamSpecs): ScaledProposalDraft | null {
  // `remove` and `toggle` carry no strength: nothing to scale.
  if (parsed.action !== 'add' && parsed.action !== 'update') return null;
  let hasScalable = false;
  let identity = true;
  let params: Record<string, AgentEffectParamV1> | undefined;
  if (parsed.params !== undefined) {
    const scaled = scaleRegistryParams(specs, parsed.params, scale);
    params = scaled.params;
    hasScalable = scaled.hasScalable;
    identity = scaled.identity;
  }
  const opacity = applyOpacityScale(parsed.opacityBps, 1, scale);
  if (opacity) {
    hasScalable = true;
    if (!opacity.identity) identity = false;
  }
  if (!hasScalable) return null;
  return {
    raw: {
      action: parsed.action,
      target: parsed.target,
      ...(parsed.layer !== undefined ? { layer: parsed.layer } : {}),
      ...(parsed.effectIndex !== undefined ? { effectIndex: parsed.effectIndex } : {}),
      op: parsed.op,
      ...(params !== undefined ? { params } : {}),
      ...(opacity ? { opacityBps: opacity.opacityBps } : {}),
    },
    identity,
  };
}

function scaleAddAdjustmentProposal(parsed: AgentAddAdjustmentV1, scale: number, specs: RegistryParamSpecs): ScaledProposalDraft | null {
  const scaled = scaleRegistryParams(specs, parsed.params, scale);
  let hasScalable = scaled.hasScalable;
  let identity = scaled.identity;
  const opacity = applyOpacityScale(parsed.opacityBps, 1, scale);
  if (opacity) {
    hasScalable = true;
    if (!opacity.identity) identity = false;
  }
  if (!hasScalable) return null;
  return {
    raw: {
      action: parsed.action,
      target: parsed.target,
      ...(parsed.layer !== undefined ? { layer: parsed.layer } : {}),
      op: parsed.op,
      params: scaled.params,
      ...(opacity ? { opacityBps: opacity.opacityBps } : {}),
    },
    identity,
  };
}

function scaleLayerPropertiesProposal(parsed: AgentSetLayerPropertiesV1, scale: number): ScaledProposalDraft | null {
  // Visibility and blend mode carry no strength; only opacity scales.
  const opacity = applyOpacityScale(parsed.opacityBps, 0, scale);
  if (!opacity) return null;
  return {
    raw: {
      layer: parsed.layer,
      ...(parsed.visible !== undefined ? { visible: parsed.visible } : {}),
      opacityBps: opacity.opacityBps,
      ...(parsed.blendMode !== undefined ? { blendMode: parsed.blendMode } : {}),
    },
    identity: opacity.identity && parsed.visible === undefined && parsed.blendMode === undefined,
  };
}

function reparseProposal(family: ProposalPreviewableFamilyV1, raw: unknown): unknown | null {
  switch (family) {
    case 'manage-effect':
      return parseAgentManageEffectV1(raw);
    case 'add-adjustment':
      return parseAgentAddAdjustmentV1(raw);
    case 'set-layer-properties':
      return parseAgentSetLayerPropertiesV1(raw);
  }
}

function registryExactValues(
  op: AgentManageEffectV1['op'] | AgentAddAdjustmentV1['op'],
  params: Readonly<Record<string, AgentEffectParamV1>> | undefined,
  opacityBps: number | undefined,
): readonly ProposalStrengthVariantExactValueV1[] {
  const values: ProposalStrengthVariantExactValueV1[] = [];
  if (params) {
    for (const spec of getOpDefinition(op).params) {
      const value = params[spec.name];
      if (
        (spec.kind === 'slider' || spec.kind === 'angle') &&
        typeof value === 'number'
      ) {
        values.push(
          frozen({
            parameter: spec.name,
            label: spec.label,
            value,
            suffix: spec.suffix ?? null,
          }),
        );
      }
    }
  }
  if (opacityBps !== undefined) {
    values.push(
      frozen({
        parameter: 'opacityBps',
        label: 'Opacity',
        value: opacityBps / 100,
        suffix: '%',
      }),
    );
  }
  return Object.freeze(values);
}

/**
 * Exact values displayed beside a rendered option. The same closed parser and
 * registry that admitted/scaled the proposal supply every label and suffix;
 * raw provider parameter ids never become option copy.
 */
function proposalStrengthVariantExactValues(
  family: ProposalPreviewableFamilyV1,
  proposal: unknown,
): readonly ProposalStrengthVariantExactValueV1[] {
  switch (family) {
    case 'manage-effect': {
      const parsed = parseAgentManageEffectV1(proposal);
      return parsed
        ? registryExactValues(parsed.op, parsed.params, parsed.opacityBps)
        : Object.freeze([]);
    }
    case 'add-adjustment': {
      const parsed = parseAgentAddAdjustmentV1(proposal);
      return parsed
        ? registryExactValues(parsed.op, parsed.params, parsed.opacityBps)
        : Object.freeze([]);
    }
    case 'set-layer-properties': {
      const parsed = parseAgentSetLayerPropertiesV1(proposal);
      return parsed?.opacityBps === undefined
        ? Object.freeze([])
        : Object.freeze([
            frozen({
              parameter: 'opacityBps',
              label: 'Opacity',
              value: parsed.opacityBps / 100,
              suffix: '%',
            }),
          ]);
    }
  }
}

/**
 * Whether a locally derived variant is canonically the same proposal the
 * review card already holds. Reference equality is deliberately insufficient:
 * every derived variant is re-parsed into a fresh frozen object, including the
 * 100% “Proposed” option. Any parse/canonicalization doubt returns false so a
 * caller can conservatively treat the candidate as changed.
 */
export function proposalStrengthVariantMatchesSource(
  source: ProposalPreviewableRequestV1,
  variant: Pick<ProposalStrengthVariantV1, 'family' | 'proposal'>,
): boolean {
  if (source.family !== variant.family) return false;
  const sourceProposal = reparseProposal(source.family, source.proposal);
  const candidateProposal = reparseProposal(variant.family, variant.proposal);
  if (sourceProposal === null || candidateProposal === null) return false;
  try {
    return canonicalStableJson(
      { family: source.family, proposal: sourceProposal },
      VARIANT_CANONICAL_BUDGET,
    ) === canonicalStableJson(
      { family: variant.family, proposal: candidateProposal },
      VARIANT_CANONICAL_BUDGET,
    );
  } catch {
    return false;
  }
}

function variantRequest(source: PreviewableRequest, proposal: unknown): ProposalPreviewableRequestV1 {
  if (source.family === 'set-layer-properties') {
    return frozen({ family: source.family, layerBinding: source.layerBinding, proposal });
  }
  return frozen({
    family: source.family,
    documentBinding: source.documentBinding,
    ...(source.layerBinding !== undefined ? { layerBinding: source.layerBinding } : {}),
    proposal,
  });
}

/**
 * Whether every mutable field of a parsed proposal is pure magnitude — a
 * numeric registry slider/angle parameter, or optional opacity. A parameter
 * this registry-only function cannot prove neutral for (an enum, a checkbox, a
 * colour, a fixed numeric array, a visibility or blend-mode delta) makes the
 * proposal ineligible for continuous strength: there is no defined "0% of a
 * blend mode", and scaling a proposal while silently carrying an orthogonal
 * change along would attribute that change to the operator's hand.
 */
function paramsAreMagnitudePure(
  specs: RegistryParamSpecs,
  source: Readonly<Record<string, AgentEffectParamV1>> | undefined,
): boolean {
  if (source === undefined) return true;
  for (const [key, value] of Object.entries(source)) {
    const spec = specs.get(key);
    if (!spec) return false;
    if (spec.kind !== 'slider' && spec.kind !== 'angle') return false;
    if (typeof value !== 'number') return false;
    if (typeof spec.defaultValue !== 'number') return false;
  }
  return true;
}

/**
 * One resolved family scaler, shared by both call modes so there is exactly
 * one scaling implementation in this module.
 */
type StrengthScalerResolution =
  | Readonly<{
      code: 'resolved';
      previewable: PreviewableRequest;
      family: ProposalPreviewableFamilyV1;
      scaledFor: (scale: number) => ScaledProposalDraft | null;
      magnitudePure: boolean;
    }>
  | Readonly<{ code: 'family-not-previewable'; family: ProposalPreviewRejectedFamilyV1 }>
  | Readonly<{ code: 'unknown-family' }>
  | Readonly<{ code: 'invalid-proposal' }>;

function resolveStrengthScaler(request: AgentProposalPreviewRequestV1): StrengthScalerResolution {
  const classified = classifyPreviewRequest(request);
  if (classified.code !== 'previewable') return classified;
  const previewable = classified.request;
  switch (previewable.family) {
    case 'manage-effect': {
      const parsed = parseAgentManageEffectV1(previewable.proposal);
      if (!parsed) return frozen({ code: 'invalid-proposal' as const });
      const specs = registryParamSpecs(parsed.op);
      return {
        code: 'resolved',
        previewable,
        family: previewable.family,
        scaledFor: (scale) => scaleManageEffectProposal(parsed, scale, specs),
        // `enabled` belongs to `toggle`, which carries no strength at all.
        magnitudePure: parsed.enabled === undefined && paramsAreMagnitudePure(specs, parsed.params),
      };
    }
    case 'add-adjustment': {
      const parsed = parseAgentAddAdjustmentV1(previewable.proposal);
      if (!parsed) return frozen({ code: 'invalid-proposal' as const });
      const specs = registryParamSpecs(parsed.op);
      return {
        code: 'resolved',
        previewable,
        family: previewable.family,
        scaledFor: (scale) => scaleAddAdjustmentProposal(parsed, scale, specs),
        magnitudePure: paramsAreMagnitudePure(specs, parsed.params),
      };
    }
    case 'set-layer-properties': {
      const parsed = parseAgentSetLayerPropertiesV1(previewable.proposal);
      if (!parsed) return frozen({ code: 'invalid-proposal' as const });
      return {
        code: 'resolved',
        previewable,
        family: previewable.family,
        scaledFor: (scale) => scaleLayerPropertiesProposal(parsed, scale),
        magnitudePure:
          parsed.opacityBps !== undefined
          && parsed.visible === undefined
          && parsed.blendMode === undefined,
      };
    }
  }
}

/** Presentation admission only; runtime derivation still validates each release. */
export function proposalStrengthContinuousEligibleV2(request: AgentProposalPreviewRequestV1): boolean {
  const resolved = resolveStrengthScaler(request);
  if (resolved.code !== 'resolved' || !resolved.magnitudePure) return false;
  const proposed = resolved.scaledFor(1);
  return proposed !== null && !proposed.identity;
}

type FixedStrengthDraftV1 = Readonly<{
  scalePercent: ProposalStrengthVariantScalePercentV1;
  canonical: string;
  proposal: unknown;
}>;

/** Shared fixed-option admission keeps display eligibility and derivation in agreement. */
function collectFixedStrengthDraftsV1(
  resolved: Extract<StrengthScalerResolution, { code: 'resolved' }>,
): readonly FixedStrengthDraftV1[] | null {
  const { previewable, scaledFor } = resolved;
  const drafts: FixedStrengthDraftV1[] = [];
  const seen = new Set<string>();
  for (const scalePercent of PROPOSAL_STRENGTH_VARIANT_SCALES_PERCENT) {
    const draft = scaledFor(scalePercent / 100);
    if (!draft) return null;
    if (draft.identity) continue;
    let canonical: string;
    try {
      canonical = canonicalStableJson({ family: previewable.family, proposal: draft.raw }, VARIANT_CANONICAL_BUDGET);
    } catch {
      continue;
    }
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    // V1 fingerprints the raw draft; closed reparsing still admits each candidate.
    const proposal = reparseProposal(previewable.family, draft.raw);
    if (proposal === null) continue;
    drafts.push(frozen({ scalePercent, canonical, proposal }));
  }
  return drafts.length >= 2 ? Object.freeze(drafts) : null;
}

/** Fixed options can retain orthogonal fields; continuous magnitude purity does not apply. */
export function proposalStrengthFixedEligibleV1(request: AgentProposalPreviewRequestV1): boolean {
  const resolved = resolveStrengthScaler(request);
  return resolved.code === 'resolved' && collectFixedStrengthDraftsV1(resolved) !== null;
}

/**
 * Validates a caller's scale list before any classification or hashing work:
 * a dense array of 1–`PROPOSAL_STRENGTH_MAX_REQUESTED_VARIANTS_V2` uncoerced
 * safe integers, each inside the inclusive per-mille bounds, on an object with
 * no extra keys and no symbols. Returns null for anything else — a coercible
 * string, a float, `NaN`, a hole, a fourth entry, or a decorated array.
 */
function parseStrengthScaleRequestV2(scales: unknown): readonly number[] | null {
  if (typeof scales !== 'object' || scales === null || Array.isArray(scales)) return null;
  if (Object.getOwnPropertySymbols(scales).length > 0) return null;
  const keys = Object.keys(scales);
  if (keys.length !== 1 || keys[0] !== 'strengthsPermille') return null;
  const list = (scales as { strengthsPermille: unknown }).strengthsPermille;
  if (!Array.isArray(list)) return null;
  if (list.length < 1 || list.length > PROPOSAL_STRENGTH_MAX_REQUESTED_VARIANTS_V2) return null;
  if (Object.getOwnPropertySymbols(list).length > 0) return null;
  // Dense and undecorated: a hole shortens `Object.keys`, an extra own
  // property lengthens it.
  if (Object.keys(list).length !== list.length) return null;
  const permilles: number[] = [];
  for (let index = 0; index < list.length; index += 1) {
    const value: unknown = list[index];
    if (typeof value !== 'number' || !Number.isSafeInteger(value)) return null;
    if (value < PROPOSAL_STRENGTH_MIN_PERMILLE_V2 || value > PROPOSAL_STRENGTH_MAX_PERMILLE_V2) return null;
    // `-0` is a safe integer inside bounds; normalize so the recorded strength
    // and its canonical JSON can never disagree about the same position.
    permilles.push(value === 0 ? 0 : value);
  }
  return Object.freeze(permilles);
}

/**
 * The continuous derivation. Every requested position is scaled from the same
 * registry-neutral baseline as the fixed tuple, clamped inside the already
 * validated parameter ranges, RE-PARSED through the closed family parser, and
 * only then canonicalized and fingerprinted — so the digest always describes
 * the concrete proposal that would actually execute, never the requested one.
 *
 * An explicitly requested 0 is retained, not skipped: it is the registry-
 * neutral endpoint and a real releasable proposal. A source that is ALREADY at
 * its neutral baseline still refuses with `no-scalable-delta`, because it has
 * no delta to scale in the first place.
 */
async function deriveStrengthVariantsPermille(
  resolved: Extract<StrengthScalerResolution, { code: 'resolved' }>,
  permilles: readonly number[],
): Promise<ProposalStrengthVariantDerivationV2> {
  if (!resolved.magnitudePure) return frozen({ code: 'not-magnitude-pure' as const });
  const proposed = resolved.scaledFor(PROPOSAL_STRENGTH_PROPOSED_PERMILLE_V2 / 1_000);
  if (!proposed) return frozen({ code: 'no-scalable-delta' as const });
  if (proposed.identity) return frozen({ code: 'no-scalable-delta' as const });
  const variants: ProposalStrengthVariantV2[] = [];
  const seen = new Set<string>();
  for (const strengthPermille of permilles) {
    const draft = resolved.scaledFor(strengthPermille / 1_000);
    if (!draft) return frozen({ code: 'no-scalable-delta' as const });
    // Fail closed for the WHOLE request: a caller asking for one position must
    // never receive a silently different one, and a caller asking for three
    // must never receive a partial set.
    const proposal = reparseProposal(resolved.family, draft.raw);
    if (proposal === null) return frozen({ code: 'invalid-proposal' as const });
    let canonical: string;
    try {
      canonical = canonicalStableJson(
        { family: resolved.family, proposal },
        VARIANT_CANONICAL_BUDGET,
      );
    } catch {
      return frozen({ code: 'invalid-proposal' as const });
    }
    // Two positions that clamp onto the same concrete proposal are one
    // proposal, not two grants.
    if (seen.has(canonical)) continue;
    seen.add(canonical);
    const fingerprint = await sha256Text(canonical, {
      domain: PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2,
    });
    variants.push(frozen({
      strengthPermille,
      family: resolved.family,
      fingerprint,
      proposal,
      exactValues: proposalStrengthVariantExactValues(resolved.family, proposal),
      request: variantRequest(resolved.previewable, proposal),
      atNeutralBaseline: draft.identity,
    }));
  }
  if (variants.length === 0) return frozen({ code: 'no-scalable-delta' as const });
  return frozen({
    code: 'derived' as const,
    family: resolved.family,
    variants: Object.freeze(variants),
  });
}

/**
 * The canonical V2 fingerprint of a source request's own proposal, so a caller
 * binding a release can state the exact base it departed from without
 * re-deriving it. Returns null for a non-previewable family, a proposal the
 * closed parser refuses, or a canonicalization the budget rejects.
 */
export async function fingerprintProposalStrengthSourceV2(
  request: AgentProposalPreviewRequestV1,
): Promise<Sha256Hex | null> {
  const classified = classifyPreviewRequest(request);
  if (classified.code !== 'previewable') return null;
  const proposal = reparseProposal(classified.request.family, classified.request.proposal);
  if (proposal === null) return null;
  let canonical: string;
  try {
    canonical = canonicalStableJson(
      { family: classified.request.family, proposal },
      VARIANT_CANONICAL_BUDGET,
    );
  } catch {
    return null;
  }
  return sha256Text(canonical, { domain: PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN_V2 });
}

/**
 * Derives bounded strength variants of a previewable proposal, clamped
 * strictly inside the already-validated parameter ranges. Derivation is pure —
 * it never touches the document.
 *
 * Two call modes over ONE scaler:
 *
 * - **Fixed tuple (no `scales`).** The shipped Compare Options contract: 50%,
 *   100% and 150% of the proposed delta, identity candidates skipped, clamp
 *   collisions deduplicated, and the minimum-two refusal below. That guard
 *   belongs to this mode alone — a fixed sheet with one survivor has nothing
 *   to compare, so it is honest there and meaningless anywhere else.
 * - **Caller-supplied per mille (`scales`).** 1–3 exact positions from 0 to
 *   2000 per mille; one survivor is a complete answer, an explicitly requested
 *   0 is retained as the registry-neutral endpoint, magnitude purity is
 *   proved, and the fingerprint covers the re-parsed proposal.
 *
 * In both modes `no-scalable-delta` keeps its honest meaning: a source with no
 * magnitude-pure scalar delta, including a source already sitting on its
 * neutral baseline.
 */
export async function deriveProposalStrengthVariants(
  request: AgentProposalPreviewRequestV1,
): Promise<ProposalStrengthVariantDerivationV1>;
export async function deriveProposalStrengthVariants(
  request: AgentProposalPreviewRequestV1,
  scales: ProposalStrengthScaleRequestV2,
): Promise<ProposalStrengthVariantDerivationV2>;
export async function deriveProposalStrengthVariants(
  request: AgentProposalPreviewRequestV1,
  scales?: ProposalStrengthScaleRequestV2,
): Promise<ProposalStrengthVariantDerivationV1 | ProposalStrengthVariantDerivationV2> {
  if (scales !== undefined) {
    // The scale list is validated before any classification or hashing work.
    const permilles = parseStrengthScaleRequestV2(scales);
    if (permilles === null) return frozen({ code: 'invalid-scale-request' as const });
    const resolved = resolveStrengthScaler(request);
    if (resolved.code !== 'resolved') return resolved;
    return deriveStrengthVariantsPermille(resolved, permilles);
  }
  const resolved = resolveStrengthScaler(request);
  if (resolved.code !== 'resolved') return resolved;
  const { previewable } = resolved;
  const drafts = collectFixedStrengthDraftsV1(resolved);
  if (!drafts) return frozen({ code: 'no-scalable-delta' as const });
  const variants: ProposalStrengthVariantV1[] = [];
  for (const { scalePercent, canonical, proposal } of drafts) {
    const fingerprint = await sha256Text(canonical, { domain: PROPOSAL_STRENGTH_VARIANT_FINGERPRINT_DOMAIN });
    variants.push(frozen({
      scalePercent,
      family: previewable.family,
      fingerprint,
      proposal,
      exactValues: proposalStrengthVariantExactValues(
        previewable.family,
        proposal,
      ),
      request: variantRequest(previewable, proposal),
    }));
  }
  return frozen({ code: 'derived' as const, family: previewable.family, variants: Object.freeze(variants) });
}

type TransientExecutionResult =
  | AgentEffectExecutionResultV1
  | AgentAdjustmentExecutionResultV1
  | AgentLayerExecutionResultV1;

/**
 * Applies the proposal to the disposable branch through the existing checked
 * family executor. The branch revision it publishes never survives the
 * enclosing `withRevertedDocumentState`, and its receipt is discarded here so
 * a preview can never smuggle out execution evidence.
 */
function executeProposalOnBranch(
  request: PreviewableRequest,
  expectedDocument: Document,
  runtime: ProposalPreviewCoordinatorRuntime,
  signal: AbortSignal,
): Promise<TransientExecutionResult> {
  const options = {
    expectedDocument,
    signal,
    assertActive: () => !signal.aborted,
    ...(runtime.gate ? { gate: runtime.gate } : {}),
  };
  switch (request.family) {
    case 'manage-effect':
      return executeAgentManageEffectV1(request.documentBinding, request.layerBinding, request.proposal, options);
    case 'add-adjustment':
      return executeAgentAddAdjustmentV1(request.documentBinding, request.layerBinding, request.proposal, options);
    case 'set-layer-properties':
      return executeAgentSetLayerPropertiesV1(request.layerBinding, request.proposal, options);
  }
}

function abortLikeError(error: unknown): boolean {
  try {
    return error instanceof Error && error.name === 'AbortError';
  } catch {
    return false;
  }
}

function safeGeneration(runtime: ProposalPreviewCoordinatorRuntime): number | null {
  try {
    const generation = runtime.readGeneration();
    return Number.isSafeInteger(generation) && generation >= 0 ? generation : null;
  } catch {
    return null;
  }
}

/**
 * One comparison-wide source witness. Exact object identity closes same-id /
 * same-revision ABA gaps while the generation protects Canvas-hosted resource
 * changes that do not need to replace the model object.
 */
interface PreviewSourceWitness {
  readonly document: Document;
  readonly history: unknown;
  readonly generation: number;
}

function capturePreviewSourceWitness(
  runtime: ProposalPreviewCoordinatorRuntime,
):
  | Readonly<{ code: 'witness'; witness: PreviewSourceWitness }>
  | Readonly<{ code: 'document-missing' }>
  | Readonly<{ code: 'witness-unavailable' }> {
  const generation = safeGeneration(runtime);
  if (generation === null) return frozen({ code: 'witness-unavailable' as const });
  const state = useEditorStore.getState();
  if (!state.document) return frozen({ code: 'document-missing' as const });
  return frozen({
    code: 'witness' as const,
    witness: frozen({
      document: state.document,
      history: state.history,
      generation,
    }),
  });
}

function previewSourceWitnessIsLive(
  runtime: ProposalPreviewCoordinatorRuntime,
  witness: PreviewSourceWitness,
): boolean {
  try {
    const state = useEditorStore.getState();
    return (
      state.document === witness.document &&
      state.history === witness.history &&
      safeGeneration(runtime) === witness.generation
    );
  } catch {
    return false;
  }
}

async function renderProposalPreviewOnce(
  runtime: ProposalPreviewCoordinatorRuntime,
  request: AgentProposalPreviewRequestV1,
  signal: AbortSignal,
  expectedSource?: PreviewSourceWitness,
): Promise<ProposalPreviewOutcomeV1> {
  const classified = classifyPreviewRequest(request);
  if (classified.code !== 'previewable') return classified;
  const previewable = classified.request;
  if (reparseProposal(previewable.family, previewable.proposal) === null) return frozen({ code: 'invalid-proposal' as const });
  if (signal.aborted) return CANCELLED;

  const withRevertedDocumentState = runtime.actions.withRevertedDocumentState;
  if (!withRevertedDocumentState) return frozen({ code: 'branch-unavailable' as const });
  const captured = capturePreviewSourceWitness(runtime);
  if (captured.code !== 'witness') return captured;
  const sourceWitness = captured.witness;
  if (
    expectedSource &&
    (sourceWitness.document !== expectedSource.document ||
      sourceWitness.history !== expectedSource.history ||
      sourceWitness.generation !== expectedSource.generation)
  )
    return frozen({ code: 'document-changed' as const });
  const source = sourceWitness.document;
  const historyBefore = sourceWitness.history;

  let outcome: ProposalPreviewOutcomeV1 | null = null;
  let branchError: unknown = null;
  let branchFailed = false;
  try {
    await withRevertedDocumentState(async () => {
      if (signal.aborted) {
        outcome = CANCELLED;
        return;
      }
      const execution = await executeProposalOnBranch(previewable, source, runtime, signal);
      if (signal.aborted) {
        outcome = CANCELLED;
        return;
      }
      if (execution.code !== 'committed') {
        outcome = execution.code === 'cancelled'
          ? CANCELLED
          : frozen({ code: 'proposal-not-applicable' as const, detail: execution.code });
        return;
      }
      const previewDocument = useEditorStore.getState().document;
      if (!previewDocument || previewDocument === source) {
        outcome = frozen({ code: 'capture-unavailable' as const });
        return;
      }
      const snapshot = await runtime.actions.snapshotComposite({
        expectedDocument: previewDocument,
        expectedRevision: previewDocument.revision,
        includeDataUrl: false,
        maxBytes: PROPOSAL_PREVIEW_MAX_BYTES,
        maxEdge: PROPOSAL_PREVIEW_MAX_EDGE,
        minEdge: PROPOSAL_PREVIEW_MIN_EDGE,
        scope: 'document',
      });
      const mimeType = snapshot ? imageMimeType(snapshot.blob.type) : null;
      if (!snapshot || !mimeType || snapshot.blob.size === 0 || snapshot.blob.size > PROPOSAL_PREVIEW_MAX_BYTES) {
        outcome = frozen({ code: 'capture-unavailable' as const });
        return;
      }
      const bytes = new Uint8Array(await snapshot.blob.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > PROPOSAL_PREVIEW_MAX_BYTES
        || !Number.isSafeInteger(snapshot.width) || !Number.isSafeInteger(snapshot.height)
        || snapshot.width < 1 || snapshot.height < 1
        || snapshot.width > PROPOSAL_PREVIEW_MAX_EDGE || snapshot.height > PROPOSAL_PREVIEW_MAX_EDGE) {
        outcome = frozen({ code: 'capture-unavailable' as const });
        return;
      }
      outcome = frozen({
        code: 'previewed' as const,
        committed: false as const,
        family: previewable.family,
        preview: frozen({
          bytes,
          byteLength: bytes.byteLength,
          height: snapshot.height,
          mimeType,
          width: snapshot.width,
        }),
        sourceRevision: source.revision,
      });
    });
  } catch (error) {
    branchFailed = true;
    branchError = error;
  }

  // The branch has ended; before anything else, prove the exact prior state
  // (document object, history object, host generation) was restored.
  let restored = false;
  try {
    const state = useEditorStore.getState();
    restored =
      state.document === source &&
      state.history === historyBefore &&
      safeGeneration(runtime) === sourceWitness.generation;
  } catch {
    restored = false;
  }
  if (!restored) return frozen({ code: 'restore-mismatch' as const });
  if (signal.aborted) return CANCELLED;
  if (branchFailed) return abortLikeError(branchError) ? CANCELLED : frozen({ code: 'capture-unavailable' as const });
  return outcome ?? frozen({ code: 'capture-unavailable' as const });
}

/**
 * Creates the queued preview coordinator. Requests run strictly FIFO — one
 * disposable branch at a time — and `dispose` cancels cooperatively: the live
 * branch still restores before its (now `cancelled`) outcome resolves, so a
 * component unmount mid-preview can never strand a transient document state.
 */
export function createProposalPreviewCoordinator(
  runtime: ProposalPreviewCoordinatorRuntime,
): ProposalPreviewCoordinator {
  let tail: Promise<unknown> = Promise.resolve();
  let disposed = false;
  const disposeController = new AbortController();
  const comparisonSets = new WeakMap<
    ProposalStrengthVariantPreviewedV1,
    Readonly<{
      variants: ReadonlySet<ProposalStrengthVariantEntryV1>;
      witness: PreviewSourceWitness;
    }>
  >();

  /** One queue job may contain one preview or the entire atomic option set. */
  const enqueue = <Outcome,>(
    options: ProposalPreviewRequestOptions,
    cancelled: Outcome,
    work: (signal: AbortSignal) => Promise<Outcome>,
  ): Promise<Outcome> => {
    if (disposed) return Promise.resolve(cancelled);
    const run = tail.then(async () => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      disposeController.signal.addEventListener('abort', abort, { once: true });
      options.signal?.addEventListener('abort', abort, { once: true });
      if (
        disposed ||
        disposeController.signal.aborted ||
        options.signal?.aborted
      )
        controller.abort();
      try {
        if (controller.signal.aborted) return cancelled;
        return await work(controller.signal);
      } finally {
        disposeController.signal.removeEventListener('abort', abort);
        options.signal?.removeEventListener('abort', abort);
      }
    });
    tail = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const requestPreview = (
    request: AgentProposalPreviewRequestV1,
    options: ProposalPreviewRequestOptions = {},
  ): Promise<ProposalPreviewOutcomeV1> =>
    enqueue<ProposalPreviewOutcomeV1>(options, CANCELLED, (signal) =>
      renderProposalPreviewOnce(runtime, request, signal),
    );

  const requestStrengthVariantPreviews = (
    request: AgentProposalPreviewRequestV1,
    options: ProposalPreviewRequestOptions = {},
  ): Promise<ProposalStrengthVariantPreviewOutcomeV1> =>
    enqueue<ProposalStrengthVariantPreviewOutcomeV1>(
      options,
      CANCELLED,
      async (signal) => {
        // Capture once, before hashing/derivation yields. Every option must
        // render from this exact source or the entire comparison is refused.
        const captured = capturePreviewSourceWitness(runtime);
        const derivation = await deriveProposalStrengthVariants(request);
        if (derivation.code !== 'derived') return derivation;
        if (signal.aborted) return CANCELLED;
        const firstScale = derivation.variants[0]?.scalePercent ?? 100;
        if (captured.code !== 'witness')
          return frozen({
            code: 'variant-preview-unavailable' as const,
            scalePercent: firstScale,
            detail: captured.code,
          });

        const witness = captured.witness;
        const entries: ProposalStrengthVariantEntryV1[] = [];
        let totalBytes = 0;
        for (const variant of derivation.variants) {
          const outcome = await renderProposalPreviewOnce(
            runtime,
            variant.request,
            signal,
            witness,
          );
          if (outcome.code === 'cancelled') return CANCELLED;
          if (outcome.code === 'restore-mismatch')
            return frozen({ code: 'restore-mismatch' as const });
          if (outcome.code !== 'previewed') {
            const detail: ProposalStrengthVariantFailureDetailV1 = outcome.code;
            return frozen({
              code: 'variant-preview-unavailable' as const,
              scalePercent: variant.scalePercent,
              detail,
            });
          }
          if (outcome.sourceRevision !== witness.document.revision) {
            return frozen({
              code: 'variant-preview-unavailable' as const,
              scalePercent: variant.scalePercent,
              detail: 'document-changed' as const,
            });
          }
          totalBytes += outcome.preview.byteLength;
          if (totalBytes > PROPOSAL_STRENGTH_VARIANT_MAX_TOTAL_BYTES) {
            return frozen({
              code: 'variant-preview-unavailable' as const,
              scalePercent: variant.scalePercent,
              detail: 'preview-budget-exceeded' as const,
            });
          }
          entries.push(
            frozen({
              ...variant,
              committed: false as const,
              preview: outcome.preview,
              sourceRevision: outcome.sourceRevision,
            }),
          );
        }
        if (entries.length < 2)
          return frozen({ code: 'no-scalable-delta' as const });
        if (!previewSourceWitnessIsLive(runtime, witness)) {
          return frozen({
            code: 'variant-preview-unavailable' as const,
            scalePercent: entries[entries.length - 1]?.scalePercent ?? 100,
            detail: 'document-changed' as const,
          });
        }
        const comparison: ProposalStrengthVariantPreviewedV1 = frozen({
          code: 'strength-variants-previewed' as const,
          committed: false as const,
          family: derivation.family,
          sourceRevision: witness.document.revision,
          variants: Object.freeze(entries),
        });
        comparisonSets.set(
          comparison,
          frozen({
            variants: new Set(entries),
            witness,
          }),
        );
        return comparison;
      },
    );

  const selectStrengthVariant = (
    comparison: ProposalStrengthVariantPreviewedV1,
    variant: ProposalStrengthVariantEntryV1,
  ): ProposalStrengthVariantSelectionOutcomeV1 => {
    if (disposed) return frozen({ code: 'selection-stale' as const });
    const registered = comparisonSets.get(comparison);
    if (!registered) return frozen({ code: 'selection-invalid' as const });
    // A forged member attempt consumes the set fail-closed; it cannot probe a
    // live token and then try a different object.
    if (!registered.variants.has(variant)) {
      comparisonSets.delete(comparison);
      return frozen({ code: 'selection-invalid' as const });
    }
    if (!previewSourceWitnessIsLive(runtime, registered.witness)) {
      comparisonSets.delete(comparison);
      return frozen({ code: 'selection-stale' as const });
    }
    comparisonSets.delete(comparison);
    return frozen({ code: 'selected' as const, variant });
  };

  return Object.freeze({
    requestPreview,
    requestStrengthVariantPreviews,
    selectStrengthVariant,
    discardStrengthVariants: (
      comparison: ProposalStrengthVariantPreviewedV1,
    ) => {
      comparisonSets.delete(comparison);
    },
    dispose: () => {
      disposed = true;
      disposeController.abort();
    },
  });
}
