import {
  AGENT_CAPABILITY_CATALOG_V1,
  type AgentCapabilityAvailability,
  type AgentCapabilityAuthority,
  type AgentCapabilityIntent,
} from './agentCapabilityCatalog';
import type { AgentCheckedLocalInvariantKindV1 } from './agentCheckedLocalInvariantProof';

/**
 * Capability discovery data only. These records never contain a command,
 * capability token, document handle, or permission grant. A caller must still
 * reach a separately-reviewed checked-local execution boundary.
 */
export const AGENT_CAPABILITY_REGISTRY_V2_VERSION = 'agent-capability-registry-v2' as const;

export type AgentCapabilityRolloutStatusV2 = 'ready' | 'rollout' | 'not-yet';
export type AgentCapabilityProviderExposureV2 = 'proposal-only' | 'summary-only' | 'none';
export type AgentCapabilitySideEffectV2 = 'none' | 'document' | 'external';
export type AgentCapabilityReviewPolicyV2 = 'review-each-mutation' | 'checked-local-review' | 'human-gesture' | 'not-available';
export type AgentCapabilitySurfaceV2 = 'agent-run' | 'reviewed-procedure-v3' | 'project-batch' | 'local-region-review' | 'canvas' | 'jobs' | 'library';

export interface AgentCapabilityRegistryRecordV2 {
  readonly id: string;
  readonly title: string;
  readonly status: AgentCapabilityRolloutStatusV2;
  /** Declares whether provider text may mention this row; it never makes it callable. */
  readonly providerExposure: AgentCapabilityProviderExposureV2;
  readonly sideEffect: AgentCapabilitySideEffectV2;
  readonly reviewPolicy: AgentCapabilityReviewPolicyV2;
  readonly surfaces: readonly AgentCapabilitySurfaceV2[];
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  /** Internal correlation keys, intentionally excluded from provider projections. */
  readonly preflightKey: string | null;
  readonly executorKey: string | null;
  readonly checkedLocalProofKinds: readonly AgentCheckedLocalInvariantKindV1[];
  /** Human-readable reason; required for all future rows so they cannot look ready. */
  readonly availabilityReason: string;
}

export interface AgentProviderCapabilityRecordV2 {
  readonly id: string;
  readonly title: string;
  readonly status: AgentCapabilityRolloutStatusV2;
  readonly providerExposure: AgentCapabilityProviderExposureV2;
  readonly sideEffect: AgentCapabilitySideEffectV2;
  readonly reviewPolicy: AgentCapabilityReviewPolicyV2;
  readonly surfaces: readonly AgentCapabilitySurfaceV2[];
  readonly inputs: readonly string[];
  readonly outputs: readonly string[];
  readonly availabilityReason: string;
}

export interface AgentCapabilityRegistrySearchV2 {
  readonly query?: string;
  readonly status?: AgentCapabilityRolloutStatusV2;
  readonly surface?: AgentCapabilitySurfaceV2;
  readonly limit?: number;
}

const MAX_SEARCH_RESULTS = 64;
const FUTURE_ID_PREFIX = 'next.';
const MOUNTED_LOCAL_CAPABILITY_IDS = new Set<string>([
  'next.parameter-candidate-sheets', 'next.planner-outcome-memory',
  'next.conversation-workspace', 'next.capability-discovery-gallery',
]);

function freezeStrings(values: readonly string[]): readonly string[] { return Object.freeze([...values]); }

function freezeRecord(record: AgentCapabilityRegistryRecordV2): AgentCapabilityRegistryRecordV2 {
  return Object.freeze({
    ...record,
    surfaces: freezeStrings(record.surfaces) as readonly AgentCapabilitySurfaceV2[],
    inputs: freezeStrings(record.inputs),
    outputs: freezeStrings(record.outputs),
    checkedLocalProofKinds: Object.freeze([...record.checkedLocalProofKinds]),
  });
}

function surfacesForCurrent(availability: AgentCapabilityAvailability): readonly AgentCapabilitySurfaceV2[] {
  if (availability === 'agent-run') return ['agent-run'];
  if (availability === 'reviewed-local') return ['canvas'];
  return ['canvas'];
}

function reviewForCurrent(authority: AgentCapabilityAuthority): AgentCapabilityReviewPolicyV2 {
  if (authority === 'checked-local') return 'checked-local-review';
  if (authority === 'human-gesture-required') return 'human-gesture';
  return 'review-each-mutation';
}

function sideEffectForCurrent(intent: AgentCapabilityIntent, availability: AgentCapabilityAvailability): AgentCapabilitySideEffectV2 {
  if (availability === 'manual-only' && intent === 'canvas-and-output') return 'external';
  if (intent === 'inspect') return 'none';
  return 'document';
}

function statusForCurrent(availability: AgentCapabilityAvailability): AgentCapabilityRolloutStatusV2 {
  if (availability === 'agent-run') return 'ready';
  if (availability === 'reviewed-local') return 'rollout';
  return 'not-yet';
}

function providerExposureForCurrent(availability: AgentCapabilityAvailability): AgentCapabilityProviderExposureV2 {
  // A local-only catalog item is intentionally absent from provider context.
  // “Summary-only” is reserved for future, provider-safe descriptive rows.
  return availability === 'agent-run' ? 'proposal-only' : 'none';
}

function availabilityReasonForCurrent(availability: AgentCapabilityAvailability): string {
  if (availability === 'agent-run') return 'Available through Agent Run only after its current-document preflight passes; every edit remains reviewed locally.';
  if (availability === 'reviewed-local') return 'Needs your exact local target and review; this discovery row cannot start the treatment.';
  return 'Not automated. Use the editor’s human-controlled picker or panel; discovery cannot request the external effect.';
}

/** Projects the existing public catalog into the richer V2 discovery shape. */
const CURRENT_CAPABILITY_RECORDS_V2: readonly AgentCapabilityRegistryRecordV2[] = Object.freeze(
  AGENT_CAPABILITY_CATALOG_V1.map((item) => freezeRecord({
    id: item.id,
    title: item.title,
    status: statusForCurrent(item.availability),
    providerExposure: providerExposureForCurrent(item.availability),
    sideEffect: sideEffectForCurrent(item.intent, item.availability),
    reviewPolicy: reviewForCurrent(item.authority),
    surfaces: surfacesForCurrent(item.availability),
    inputs: Object.freeze(['reviewed-current-document']),
    outputs: Object.freeze(['review-receipt']),
    preflightKey: `catalog.${item.id}.preflight`,
    executorKey: item.availability === 'agent-run' ? `catalog.${item.id}.checked-local` : null,
    checkedLocalProofKinds: item.checkedLocalProofKinds ?? [],
    availabilityReason: availabilityReasonForCurrent(item.availability),
  })),
);

const FUTURE_CAPABILITY_RECORDS_V2: readonly AgentCapabilityRegistryRecordV2[] = Object.freeze([
  freezeRecord({ id: 'next.local-segmentation-masks', title: 'Local Segmentation Mask Candidates', status: 'rollout', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'not-available', surfaces: ['local-region-review'], inputs: ['local-composite-preview'], outputs: ['non-authorizing-mask-candidate'], preflightKey: null, executorKey: null, checkedLocalProofKinds: [], availabilityReason: 'A local candidate waits for a person to accept the exact subject or background mask; it is never target or mask authority.' }),
  freezeRecord({ id: 'next.parameter-candidate-sheets', title: 'Parameter Candidate Contact Sheets', status: 'ready', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run', 'canvas'], inputs: ['reviewed-current-document', 'bounded-parameter-variants'], outputs: ['non-authorizing-candidate-set'], preflightKey: 'parameter-candidate-coordinator.preflight', executorKey: 'parameter-candidate-coordinator.review', checkedLocalProofKinds: [], availabilityReason: 'Available locally as a reviewed comparison. Choosing a candidate still starts a separate local review.' }),
  freezeRecord({ id: 'next.bounded-export-grant', title: 'Bounded Export Grant', status: 'rollout', providerExposure: 'none', sideEffect: 'external', reviewPolicy: 'human-gesture', surfaces: ['agent-run', 'canvas'], inputs: ['human-approved-export-grant'], outputs: ['external-effect-receipt'], preflightKey: 'agent-output-workspace.export-preflight', executorKey: 'agent-output-workspace.export-review', checkedLocalProofKinds: [], availabilityReason: 'Needs your approved format and filename pattern; the browser download remains a one-use human gesture.' }),
  freezeRecord({ id: 'next.place-linked-document', title: 'Reviewed Embedded Document Copy', status: 'rollout', providerExposure: 'none', sideEffect: 'document', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run', 'canvas'], inputs: ['reviewed-source-document-witness', 'reviewed-target-document-witness'], outputs: ['reversible-layer-placement'], preflightKey: 'agent-output-workspace.copy-preflight', executorKey: 'agent-output-workspace.copy-review', checkedLocalProofKinds: [], availabilityReason: 'Needs your local source-tab choice and exact copy review. It creates an embedded copy, never a live link.' }),
  freezeRecord({ id: 'next.procedure-skill-library', title: 'Procedure Skill Library', status: 'rollout', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['library', 'reviewed-procedure-v3'], inputs: ['versioned-parameterized-procedure'], outputs: ['local-skill-reference'], preflightKey: 'procedure-skill-library.preflight', executorKey: 'procedure-skill-library.review', checkedLocalProofKinds: [], availabilityReason: 'Needs your skill and parameter choices. Loading a local skill prepares a separate procedure review; it does not execute it.' }),
  freezeRecord({ id: 'next.durable-agent-runs', title: 'Durable Resumable Agent Runs', status: 'rollout', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run', 'jobs'], inputs: ['privacy-safe-run-checkpoint'], outputs: ['local-resume-record'], preflightKey: 'automation-jobs.resume-preflight', executorKey: 'automation-jobs.review', checkedLocalProofKinds: [], availabilityReason: 'Needs your resume or recovery choice. A persisted checkpoint is re-witnessed and reviewed before work continues.' }),
  freezeRecord({ id: 'next.planner-outcome-memory', title: 'Local Planner Outcome Memory', status: 'ready', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run', 'library'], inputs: ['privacy-safe-success-receipt'], outputs: ['local-planning-example'], preflightKey: 'automation-memory.preflight', executorKey: 'automation-memory.review', checkedLocalProofKinds: [], availabilityReason: 'Available locally as advisory planning memory. It contains no document state and never adds provider authority.' }),
  freezeRecord({ id: 'next.conversation-workspace', title: 'Conversational Agent Workspace', status: 'ready', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run'], inputs: ['human-goal'], outputs: ['human-readable-review-cards'], preflightKey: 'agent-conversation.preflight', executorKey: 'agent-conversation.review', checkedLocalProofKinds: [], availabilityReason: 'Available locally for explicit proposal and result review. It does not bypass plan, review, or execution boundaries.' }),
  freezeRecord({ id: 'next.session-trust-dial', title: 'Session Review Trust Dial', status: 'rollout', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run'], inputs: ['human-session-review-choice'], outputs: ['review-presentation-preference'], preflightKey: 'agent-trust-dial.preflight', executorKey: 'agent-trust-dial.review', checkedLocalProofKinds: [], availabilityReason: 'Needs your session review choice. It never weakens exact local checks, one-use authority, or destructive-action review.' }),
  freezeRecord({ id: 'next.capability-discovery-gallery', title: 'Capability Discovery Gallery', status: 'ready', providerExposure: 'none', sideEffect: 'none', reviewPolicy: 'review-each-mutation', surfaces: ['agent-run'], inputs: ['capability-registry-record'], outputs: ['human-visible-starter'], preflightKey: 'agent-capability-browser.preflight', executorKey: 'agent-capability-browser.route', checkedLocalProofKinds: [], availabilityReason: 'Available locally to describe bounded goals and typed local handoffs. Discovery neither approves nor executes work.' }),
]);

export const AGENT_CAPABILITY_REGISTRY_V2: readonly AgentCapabilityRegistryRecordV2[] = Object.freeze([
  ...CURRENT_CAPABILITY_RECORDS_V2,
  ...FUTURE_CAPABILITY_RECORDS_V2,
]);

function normalizedWords(value: string): readonly string[] { return value.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []; }

export function searchAgentCapabilityRegistryV2(options: AgentCapabilityRegistrySearchV2 = {}): readonly AgentCapabilityRegistryRecordV2[] {
  const limit = Number.isSafeInteger(options.limit) ? Math.max(1, Math.min(MAX_SEARCH_RESULTS, options.limit!)) : MAX_SEARCH_RESULTS;
  const words = normalizedWords(options.query ?? '');
  return AGENT_CAPABILITY_REGISTRY_V2.filter((record) => {
    if (options.status && record.status !== options.status) return false;
    if (options.surface && !record.surfaces.includes(options.surface)) return false;
    const searchable = normalizedWords([record.id, record.title, record.availabilityReason, ...record.inputs, ...record.outputs].join(' '));
    return words.every((word) => searchable.some((candidate) => candidate.includes(word)));
  }).slice(0, limit);
}

/** Removes all implementation-routing fields before a record can leave local discovery code. */
export function projectAgentCapabilityRegistryForProviderV2(): readonly AgentProviderCapabilityRecordV2[] {
  return Object.freeze(AGENT_CAPABILITY_REGISTRY_V2
    .filter((record) => record.providerExposure !== 'none')
    .map((record) => Object.freeze({
      id: record.id,
      title: record.title,
      status: record.status,
      providerExposure: record.providerExposure,
      sideEffect: record.sideEffect,
      reviewPolicy: record.reviewPolicy,
      surfaces: record.surfaces,
      inputs: record.inputs,
      outputs: record.outputs,
      availabilityReason: record.availabilityReason,
    })));
}

/** Reports catalog/registry parity without granting or validating any execution. */
export function agentCapabilityRegistryParityV2(): Readonly<{ readonly missingCurrentIds: readonly string[]; readonly duplicateIds: readonly string[]; readonly invalidFutureIds: readonly string[]; readonly invalidReadyIds: readonly string[]; readonly localOnlyProviderIds: readonly string[] }> {
  const ids = new Set<string>();
  const duplicateIds: string[] = [];
  for (const record of AGENT_CAPABILITY_REGISTRY_V2) {
    if (ids.has(record.id)) duplicateIds.push(record.id);
    ids.add(record.id);
  }
  const missingCurrentIds = AGENT_CAPABILITY_CATALOG_V1.filter((item) => !ids.has(item.id)).map((item) => item.id);
  const invalidFutureIds = AGENT_CAPABILITY_REGISTRY_V2
    .filter((record) => record.id.startsWith(FUTURE_ID_PREFIX) && record.status === 'not-yet')
    .map((record) => record.id);
  const catalogById = new Map(AGENT_CAPABILITY_CATALOG_V1.map((item) => [item.id, item]));
  const invalidReadyIds = AGENT_CAPABILITY_REGISTRY_V2
    .filter((record) => record.status === 'ready' && (record.preflightKey === null || record.executorKey === null || (!MOUNTED_LOCAL_CAPABILITY_IDS.has(record.id) && catalogById.get(record.id)?.availability !== 'agent-run')))
    .map((record) => record.id);
  const localOnlyProviderIds = AGENT_CAPABILITY_REGISTRY_V2
    .filter((record) => {
      const catalogItem = catalogById.get(record.id);
      return catalogItem !== undefined && catalogItem.availability !== 'agent-run' && record.providerExposure !== 'none';
    })
    .map((record) => record.id);
  const futureProviderIds = AGENT_CAPABILITY_REGISTRY_V2.filter((record) => record.id.startsWith(FUTURE_ID_PREFIX) && record.providerExposure !== 'none').map((record) => record.id);
  return Object.freeze({
    missingCurrentIds: Object.freeze(missingCurrentIds),
    duplicateIds: Object.freeze(duplicateIds),
    invalidFutureIds: Object.freeze(invalidFutureIds),
    invalidReadyIds: Object.freeze(invalidReadyIds),
    localOnlyProviderIds: Object.freeze(localOnlyProviderIds),
    futureProviderIds: Object.freeze(futureProviderIds),
  });
}
