import type { Document } from '@/model/Document';
import type { AgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import {
  isMintedSelectionScopedAdjustmentPlanV1,
  type SelectionScopedAdjustmentPlanV1,
} from '@/lib/automation/agent/local/agentSelectionScopedAdjustmentPlan';

/**
 * CR7 Cut 1 — the reviewed-region capability (ADR 0073, "Capability").
 *
 * One approval of one exact preview mints one opaque, non-serializable,
 * one-use token for stage 1. Consuming it may mint stage 2, and consuming
 * that may mint stage 3 — never earlier, and never more than once each. The
 * token itself is a frozen null-prototype object with no own properties, so
 * `JSON.stringify`, a spread, a `structuredClone` or a provider payload all
 * yield `{}`: the entire binding lives in the module-private `WeakMap` below
 * and dies with the token.
 *
 * The bindings are deliberately over-specified. Every one of them is something
 * that, if it moved between approval and execution, would make the committed
 * result differ from the pixels the person approved — which is the only
 * question this module exists to answer.
 */

export const REVIEWED_REGION_STAGES_V1 = [
  'duplicate-active-raster',
  'add-mask-from-reviewed-selection',
  'add-adjustment-to-duplicate',
] as const;

export type ReviewedRegionStageV1 = typeof REVIEWED_REGION_STAGES_V1[number];

/**
 * An opaque, non-serializable, one-use stage token.
 *
 * The same shape `AgentMutationCheckpoint` uses, for the same reason: identity
 * is the capability. No document, layer, digest, parameter or id is
 * enumerable or serializable from this object — it is a frozen null-prototype
 * value, so a spread, a `JSON.stringify` or a `structuredClone` yields `{}`.
 */
export interface ReviewedRegionCapabilityV1 {
  readonly __reviewedRegionCapabilityOpaque?: never;
}

export type ReviewedRegionCapabilityRefusalV1 =
  | 'plan-not-minted'
  | 'source-not-keyless'
  | 'document-changed'
  | 'revision-changed'
  | 'generation-changed'
  | 'active-layer-changed'
  | 'selection-changed'
  | 'adjustment-changed'
  | 'stage-mismatch'
  | 'already-consumed'
  | 'revoked';

interface ReviewedRegionBindingV1 {
  readonly plan: SelectionScopedAdjustmentPlanV1;
  /** Object identity, not id+revision: an ABA document is a different photo. */
  readonly sourceDocument: Document;
  readonly documentId: string;
  readonly revision: number;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selectionWidth: number;
  readonly selectionHeight: number;
  readonly selectionDigest: string;
  readonly adjustment: AgentAddAdjustmentV1;
  readonly stage: ReviewedRegionStageV1;
  /**
   * The layer the *previous* stage produced, when there is one. Stage 1 has
   * none; stage 2 and stage 3 bind the duplicate's committed id, so a token
   * can never be spent against a layer a different stage created.
   */
  readonly duplicateLayerId: string | null;
}

type CapabilityStatus = 'live' | 'consumed' | 'revoked';

const capabilityBinding = new WeakMap<ReviewedRegionCapabilityV1, ReviewedRegionBindingV1>();
const capabilityStatus = new WeakMap<ReviewedRegionCapabilityV1, CapabilityStatus>();

/**
 * The whole live set, so a run end, a source switch or a reload-equivalent
 * teardown can revoke everything without holding a list of ids anywhere
 * durable. It is a `Set` of tokens and nothing else: no goal text, no
 * document, no bytes.
 */
const liveCapabilities = new Set<ReviewedRegionCapabilityV1>();

function mint(binding: ReviewedRegionBindingV1): ReviewedRegionCapabilityV1 {
  const capability = Object.freeze(Object.create(null)) as ReviewedRegionCapabilityV1;
  capabilityBinding.set(capability, Object.freeze(binding));
  capabilityStatus.set(capability, 'live');
  liveCapabilities.add(capability);
  return capability;
}

/**
 * The digest comparison every stage repeats.
 *
 * Separated into a named predicate because it is the single most load-bearing
 * fact in the whole composite: it is what makes "the adjustment lands inside
 * the region the person reviewed" true rather than hoped. Mutation arm A
 * neutralises exactly this call.
 */
export function selectionDigestMatches(binding: { readonly selectionDigest: string }, digest: string): boolean {
  return typeof digest === 'string' && digest.length > 0 && binding.selectionDigest === digest;
}

export interface MintReviewedRegionCapabilityInputV1 {
  readonly plan: unknown;
  /** The live run source, read from state — never the plan's own literal. */
  readonly runSource: string;
  readonly sourceDocument: Document;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selectionWidth: number;
  readonly selectionHeight: number;
  readonly selectionDigest: string;
  readonly adjustment: AgentAddAdjustmentV1;
}

export type MintReviewedRegionCapabilityResultV1 =
  | Readonly<{ ok: true; capability: ReviewedRegionCapabilityV1 }>
  | Readonly<{ ok: false; code: ReviewedRegionCapabilityRefusalV1 }>;

/**
 * Mints the stage-1 token from an approved preview, or refuses.
 *
 * This is the consent boundary in code: the caller must already have shown the
 * exact preview and received an explicit, labelled approval. Everything here
 * checks that the world has not moved since — it never *creates* permission,
 * and there is deliberately no way to mint stage 2 or stage 3 from outside.
 */
export function mintReviewedRegionAdjustmentCapabilityV1(
  input: MintReviewedRegionCapabilityInputV1,
): MintReviewedRegionCapabilityResultV1 {
  const plan = input.plan;
  // Routing provenance, checked first because everything below reads the plan.
  if (!isMintedSelectionScopedAdjustmentPlanV1(plan)) return Object.freeze({ ok: false as const, code: 'plan-not-minted' as const });
  // The live source, not the plan's self-declaration. A companion build's
  // default is `'gemini'`, so a literal would prove nothing at all.
  if (input.runSource !== plan.source) return Object.freeze({ ok: false as const, code: 'source-not-keyless' as const });
  const document = input.sourceDocument;
  if (!document || document.id !== plan.documentId) return Object.freeze({ ok: false as const, code: 'document-changed' as const });
  if (document.revision !== plan.basedOnRevision) return Object.freeze({ ok: false as const, code: 'revision-changed' as const });
  if (input.canvasGeneration !== plan.canvasGeneration) return Object.freeze({ ok: false as const, code: 'generation-changed' as const });
  if (input.activeLayerHandle !== plan.activeLayerHandle) return Object.freeze({ ok: false as const, code: 'active-layer-changed' as const });
  if (input.selectionWidth !== plan.selection.width || input.selectionHeight !== plan.selection.height) {
    return Object.freeze({ ok: false as const, code: 'selection-changed' as const });
  }
  // The same comparison the stage guard makes; approval binds the digest the
  // person reviewed, and every later stage re-proves it against this binding.
  if (!selectionDigestMatches({ selectionDigest: plan.selection.digest }, input.selectionDigest)) {
    return Object.freeze({ ok: false as const, code: 'selection-changed' as const });
  }
  if (!adjustmentsMatch(plan.adjustment, input.adjustment)) return Object.freeze({ ok: false as const, code: 'adjustment-changed' as const });

  return Object.freeze({
    ok: true as const,
    capability: mint({
      plan,
      sourceDocument: document,
      documentId: plan.documentId,
      revision: plan.basedOnRevision,
      canvasGeneration: plan.canvasGeneration,
      activeLayerHandle: plan.activeLayerHandle,
      selectionWidth: plan.selection.width,
      selectionHeight: plan.selection.height,
      selectionDigest: plan.selection.digest,
      adjustment: plan.adjustment,
      stage: 'duplicate-active-raster',
      duplicateLayerId: null,
    }),
  });
}

/**
 * Exact parameter equality for the approved adjustment.
 *
 * Compared field by field rather than by JSON, so an extra own property, a
 * different key order, or a `-0` cannot pass as the approved value.
 */
function adjustmentsMatch(approved: AgentAddAdjustmentV1, candidate: AgentAddAdjustmentV1): boolean {
  if (!candidate || approved.action !== candidate.action || approved.op !== candidate.op) return false;
  if (approved.target !== candidate.target || approved.layer !== candidate.layer) return false;
  if (approved.opacityBps !== candidate.opacityBps) return false;
  const approvedKeys = Object.keys(approved.params).sort();
  const candidateKeys = Object.keys(candidate.params).sort();
  if (approvedKeys.length !== candidateKeys.length) return false;
  for (let index = 0; index < approvedKeys.length; index += 1) {
    const key = approvedKeys[index]!;
    if (key !== candidateKeys[index]) return false;
    if (!Object.is(approved.params[key], candidate.params[key])) return false;
  }
  return true;
}

export interface ConsumeReviewedRegionCapabilityInputV1 {
  readonly capability: ReviewedRegionCapabilityV1 | null;
  readonly stage: ReviewedRegionStageV1;
  readonly runSource: string;
  /** The document as published by the previous stage, not the run's original. */
  readonly currentDocument: Document;
  readonly canvasGeneration: number;
  readonly activeLayerHandle: string;
  readonly selectionWidth: number;
  readonly selectionHeight: number;
  readonly selectionDigest: string;
  readonly adjustment: AgentAddAdjustmentV1;
  /** Required from stage 2 onward: the duplicate the previous stage committed. */
  readonly duplicateLayerId?: string | null;
}

export type ConsumeReviewedRegionCapabilityResultV1 =
  | Readonly<{ ok: true; plan: SelectionScopedAdjustmentPlanV1 }>
  | Readonly<{ ok: false; code: ReviewedRegionCapabilityRefusalV1 }>;

/**
 * Spends one stage token, or refuses.
 *
 * "Spends" is literal and happens **before** the caller awaits any work: the
 * token is marked consumed at the top of this function, so a re-entrant caller,
 * a retry, or a second executor holding the same reference gets
 * `already-consumed` rather than a second mutation.
 *
 * Note what is *not* rechecked here: the source document's object identity.
 * Stage 2 and 3 run against the document their predecessor published, which is
 * by definition a different object at a higher revision. The bindings that
 * survive the whole composite are the ones that must: id, generation, active
 * layer handle, selection dimensions and digest, and the exact adjustment.
 */
export function consumeReviewedRegionAdjustmentCapabilityV1(
  input: ConsumeReviewedRegionCapabilityInputV1,
): ConsumeReviewedRegionCapabilityResultV1 {
  const capability = input.capability;
  if (!capability) return Object.freeze({ ok: false as const, code: 'revoked' as const });
  const status = capabilityStatus.get(capability);
  if (status === 'consumed') return Object.freeze({ ok: false as const, code: 'already-consumed' as const });
  if (status !== 'live') return Object.freeze({ ok: false as const, code: 'revoked' as const });
  const binding = capabilityBinding.get(capability);
  if (!binding) return Object.freeze({ ok: false as const, code: 'revoked' as const });

  // Spend first. Everything below can only refuse; nothing can un-spend.
  capabilityStatus.set(capability, 'consumed');
  liveCapabilities.delete(capability);

  if (binding.stage !== input.stage) return Object.freeze({ ok: false as const, code: 'stage-mismatch' as const });
  if (input.runSource !== binding.plan.source) return Object.freeze({ ok: false as const, code: 'source-not-keyless' as const });
  if (!input.currentDocument || input.currentDocument.id !== binding.documentId) {
    return Object.freeze({ ok: false as const, code: 'document-changed' as const });
  }
  if (input.canvasGeneration !== binding.canvasGeneration) return Object.freeze({ ok: false as const, code: 'generation-changed' as const });
  if (input.activeLayerHandle !== binding.activeLayerHandle) return Object.freeze({ ok: false as const, code: 'active-layer-changed' as const });
  if ((input.duplicateLayerId ?? null) !== binding.duplicateLayerId) {
    return Object.freeze({ ok: false as const, code: 'stage-mismatch' as const });
  }
  if (input.selectionWidth !== binding.selectionWidth || input.selectionHeight !== binding.selectionHeight) {
    return Object.freeze({ ok: false as const, code: 'selection-changed' as const });
  }
  // CR7_MUTATION_GUARD_SELECTION_DIGEST
  if (!selectionDigestMatches(binding, input.selectionDigest)) {
    return Object.freeze({ ok: false as const, code: 'selection-changed' as const });
  }
  if (!adjustmentsMatch(binding.adjustment, input.adjustment)) return Object.freeze({ ok: false as const, code: 'adjustment-changed' as const });

  return Object.freeze({ ok: true as const, plan: binding.plan });
}

export interface MintSuccessorReviewedRegionCapabilityInputV1 {
  /** The token that was just successfully consumed. */
  readonly consumed: ReviewedRegionCapabilityV1;
  readonly stage: ReviewedRegionStageV1;
  /** The document the completed stage published. */
  readonly publishedDocument: Document;
  readonly duplicateLayerId: string;
}

/**
 * Mints the next stage's token from the one just spent, or refuses.
 *
 * A successor exists only after its predecessor's own revision, History,
 * checkpoint and witness are proven by the coordinator; this function is the
 * mechanical half of that rule and refuses on a token that was not consumed,
 * on a stage that is not the successor of the consumed one, and on a published
 * document whose revision did not advance by exactly one.
 */
export function mintSuccessorReviewedRegionCapabilityV1(
  input: MintSuccessorReviewedRegionCapabilityInputV1,
): ReviewedRegionCapabilityV1 | null {
  const binding = capabilityBinding.get(input.consumed);
  if (!binding) return null;
  if (capabilityStatus.get(input.consumed) !== 'consumed') return null;
  const previousIndex = REVIEWED_REGION_STAGES_V1.indexOf(binding.stage);
  const nextIndex = REVIEWED_REGION_STAGES_V1.indexOf(input.stage);
  if (previousIndex < 0 || nextIndex !== previousIndex + 1) return null;
  const published = input.publishedDocument;
  if (!published || published.id !== binding.documentId) return null;
  if (published.revision !== binding.revision + 1) return null;
  if (typeof input.duplicateLayerId !== 'string' || input.duplicateLayerId.length === 0) return null;
  // The duplicate id is fixed by stage 1 and may never change afterwards.
  if (binding.duplicateLayerId !== null && binding.duplicateLayerId !== input.duplicateLayerId) return null;

  return mint({
    ...binding,
    sourceDocument: published,
    revision: published.revision,
    stage: input.stage,
    duplicateLayerId: input.duplicateLayerId,
  });
}

/** Revokes one token. Idempotent; a consumed token stays consumed. */
export function revokeReviewedRegionAdjustmentCapabilityV1(
  capability: ReviewedRegionCapabilityV1 | null,
): boolean {
  if (!capability) return false;
  if (capabilityStatus.get(capability) !== 'live') return false;
  capabilityStatus.set(capability, 'revoked');
  liveCapabilities.delete(capability);
  return true;
}

/**
 * Revokes every live token: run end, source switch, document replacement,
 * preview replacement, or teardown. Returns how many were live.
 */
export function revokeAllReviewedRegionAdjustmentCapabilitiesV1(): number {
  let revoked = 0;
  for (const capability of [...liveCapabilities]) {
    capabilityStatus.set(capability, 'revoked');
    liveCapabilities.delete(capability);
    revoked += 1;
  }
  return revoked;
}

/** Test/diagnostic read: the stage a live token is for, or `null`. */
export function reviewedRegionCapabilityStageV1(
  capability: ReviewedRegionCapabilityV1 | null,
): ReviewedRegionStageV1 | null {
  if (!capability || capabilityStatus.get(capability) !== 'live') return null;
  return capabilityBinding.get(capability)?.stage ?? null;
}
