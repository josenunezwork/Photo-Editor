import type { RawTextureSnapshot } from '@/engine/gl/rawTextureSnapshot';
import type { Document } from '@/model/Document';
import type { TransientLayerResourceRequestV1 } from '@/lib/shell/transientResourcePlane';

/**
 * CC1 canonical contracts. Records are ephemeral local correlation, not authority.
 * CC2 owns region/resource proof; CC4 owns every numerical mapping and Document
 * derivation; CC9 owns exact source/frame identity and checked publication.
 * Later catalog/provider/persistence/project contracts are additive reviewed
 * changes here, never parallel unions in a consumer or arbitrary payload bags.
 */
export const CREATIVE_SESSION_VERSION_V1 = 'creative-session-v1' as const;
export const CREATIVE_INITIAL_TEMPLATE_V1 = 'cc-warm-evening-v1' as const;
export const CREATIVE_TEMPERATURE_MIN_PERMILLE_V1 = -1000;
export const CREATIVE_TEMPERATURE_MAX_PERMILLE_V1 = 1000;
export const CREATIVE_TEMPERATURE_UI_STEP_V1 = 10;
export const CREATIVE_MAX_CANDIDATES_V1 = 3;
export const CREATIVE_FIRST_SESSION_MAX_PIXELS_V1 = 3_000_000;
export const CREATIVE_MAX_INTENT_CHARACTERS_V1 = 2000;
export const CREATIVE_MAX_CORRECTIONS_V1 = 32;

export interface CreativeSessionIdentityV1 {
  /** Fresh local ID on every start/reload; never reused across runtime generations. */
  readonly sessionId: string;
  readonly assignmentId: string;
  readonly documentId: string;
  readonly generation: number;
}

/** Correlation only. CC9 additionally fences the exact live Document object. */
export interface CreativeSourceStampV1 {
  readonly documentId: string;
  readonly revision: number;
  readonly generation: number;
  readonly resourceGeneration: number;
  readonly snapshotId: string;
}

export interface CreativeInitialIntentV1 {
  readonly kind: 'initial';
  readonly templateId: typeof CREATIVE_INITIAL_TEMPLATE_V1;
}

export interface CreativeCorrectionBindingV1 {
  readonly semanticEditId: string;
  readonly regionAcceptanceId: string;
  readonly parentCandidateId: string;
  /** Immutable original whole-photo audition, never the last masked result. */
  readonly referenceCandidateId: string;
}

/** Absolute regional value; CC4 alone maps permille into registry parameters. */
export interface CreativeCorrectionIntentV1 extends CreativeCorrectionBindingV1 {
  readonly kind: 'correction';
  readonly target: 'region';
  readonly temperaturePermille: number;
  readonly tint: 0;
  readonly preservation: 'keep-complement';
}

/** Inert phrase resolution request. CC4 alone converts direction to a value. */
export interface CreativeCorrectionPhraseV1 extends CreativeCorrectionBindingV1 {
  readonly kind: 'correction-phrase';
  readonly direction: 'less' | 'more';
  readonly target: 'region';
  readonly preservation: 'keep-complement';
}

export type CreativeIntentV1 = CreativeInitialIntentV1 | CreativeCorrectionIntentV1 | CreativeWholePhotoIntentV1 | CreativeLightBalanceIntentV1;
export type CreativeCompiledRequestV1 = CreativeIntentV1 | CreativeCorrectionPhraseV1;

export interface CreativeIntentRevisionV1 {
  readonly revision: number;
  readonly previousRevision: number | null;
  readonly userText: string;
  readonly intent: CreativeIntentV1;
}

/** source is the frozen reference-source stamp, not the advancing applied head. */
export interface CreativeRegionBindingRefV1 {
  readonly acceptanceId: string;
  readonly referenceCandidateId: string;
  readonly source: CreativeSourceStampV1;
  readonly width: number;
  readonly height: number;
  readonly maskDigest: string;
  readonly sourceGridMapping: 'identity-v1';
}

/** Token shapes are never proofs; only a CC2 resolver knows minted identities. */
export interface CreativeRegionProofHandleV1 {
  readonly kind: 'creative-region-proof-v1';
  readonly token: object;
}

export interface CreativeAcceptedRegionSnapshotV1 {
  readonly binding: CreativeRegionBindingRefV1;
  /** Detached copy. Not session state, a wire payload, or a live selection. */
  readonly approvedAlpha8: Uint8Array;
  readonly resourceGeneration: number;
  /** A crop left nothing but the area in the frame, so there is no protected pixel to ask for. */
  readonly coversFrame?: true;
}

export interface CreativeRegionResolverPortV1 {
  resolveRegion(handle: CreativeRegionProofHandleV1): CreativeAcceptedRegionSnapshotV1 | null;
  regionIsCurrent(handle: CreativeRegionProofHandleV1, binding: CreativeRegionBindingRefV1): boolean;
}

export interface CreativeCandidateIdentityV1 {
  readonly sessionId: string;
  readonly candidateId: string;
  readonly parentCandidateId: string | null;
  readonly referenceCandidateId: string;
  readonly source: CreativeSourceStampV1;
  readonly intentRevision: number;
  readonly sequence: number;
}

/** Values/fingerprints originate in CC4; CC1 never adopts a node by its label. */
export interface CreativeSemanticEditOwnershipV1 {
  readonly semanticEditId: string;
  readonly referenceCandidateId: string;
  readonly operation: 'color-temperature' | 'whole-photo-catalog' | 'light-balance';
  readonly baseLayerId: string;
  readonly baseEffectId: string;
  readonly correctionLayerId: string | null;
  readonly correctionEffectId: string | null;
  readonly regionAcceptanceId: string | null;
  readonly nodeFingerprint: string;
  readonly status: 'candidate' | 'committed';
  /** Required for catalog/instrument cases; exact closed roles, never arbitrary ops. */
  readonly ownedEffects?: readonly CreativeOwnedEffectSlotV1[];
}

export interface CreativeCandidateRecordV1 {
  readonly identity: CreativeCandidateIdentityV1;
  readonly intent: CreativeIntentV1;
  readonly recipeDigest: string;
  /** CC4/host-derived retained tone for a two-sided instrument; never model input. */
  readonly regionalTemperaturePermille?: number;
  readonly ownership: CreativeSemanticEditOwnershipV1;
  readonly region: CreativeRegionBindingRefV1 | null;
}

/** Pure CC4 output; actual transient resources and frames stay outside records. */
export interface CreativeCandidateDerivationInputV1 {
  readonly identity: CreativeCandidateIdentityV1;
  readonly intent: CreativeIntentV1;
  readonly sourceDocument: Document;
  readonly referenceDocument: Document | null;
  readonly parent: CreativeCandidateRecordV1 | null;
  readonly region: CreativeAcceptedRegionSnapshotV1 | null;
  readonly ownership: CreativeSemanticEditOwnershipV1;
}

export type CreativeCandidateDerivationResultV1 =
  | Readonly<{
      code: 'derived';
      candidate: CreativeCandidateRecordV1;
      document: Document;
      affectedEffectNodeIds: readonly string[];
      resources: readonly TransientLayerResourceRequestV1[];
    }>
  | Readonly<{ code: 'refused'; reason: CreativeRefusalCodeV1 }>;

export interface CreativeCandidateDerivationPortV1 {
  deriveCandidate(input: CreativeCandidateDerivationInputV1): CreativeCandidateDerivationResultV1;
}

export type CreativeRefusalCodeV1 =
  | 'invalid-input'
  | 'unsupported-intent'
  | 'unsupported-target'
  | 'stale-document'
  | 'stale-reference'
  | 'stale-region'
  | 'stale-candidate'
  | 'ownership-changed'
  | 'preservation-failed'
  | 'preservation-unverifiable'
  | 'preview-mismatch'
  | 'capacity-refused'
  | 'photo-too-large'
  | 'atomic-commit-unavailable'
  | 'cancelled'
  | 'already-consumed'
  | 'commit-uncertain';

export type CreativeSessionPhaseV1 =
  | 'draft'
  | 'computing'
  | 'preview-ready'
  | 'accepting'
  | 'kept'
  | 'stale'
  | 'stopped'
  | 'recovery-required';

/** No Document, pixels, resolver handles, displayed frame, or authority here. */
export interface CreativeSessionStateV1 {
  readonly version: typeof CREATIVE_SESSION_VERSION_V1;
  readonly identity: CreativeSessionIdentityV1;
  readonly durability: 'ephemeral';
  readonly executionAuthority: 'none';
  readonly phase: CreativeSessionPhaseV1;
  readonly source: CreativeSourceStampV1;
  readonly intent: CreativeIntentRevisionV1 | null;
  readonly sequence: number;
  readonly correctionCount: number;
  readonly pending: CreativeCandidateIdentityV1 | null;
  readonly referenceCandidateId: string | null;
  readonly currentCandidate: CreativeCandidateRecordV1 | null;
  readonly region: CreativeRegionBindingRefV1 | null;
  readonly ownership: CreativeSemanticEditOwnershipV1 | null;
  /** Stable publication identity, independent of the next speculative candidate. */
  readonly committedOwnership: CreativeSemanticEditOwnershipV1 | null;
  /** Retained through Stop so a genuinely published result is recorded honestly. */
  readonly accepting: CreativeCandidateRecordV1 | null;
  readonly refusal: CreativeRefusalCodeV1 | null;
}

/** Trusted local events. Parse untrusted proposal data before constructing one. */
export type CreativeSessionEventV1 =
  | Readonly<{ type: 'request'; intent: CreativeIntentRevisionV1; candidate: CreativeCandidateIdentityV1 }>
  | Readonly<{ type: 'candidate-ready'; candidate: CreativeCandidateRecordV1 }>
  | Readonly<{ type: 'candidate-refused'; candidate: CreativeCandidateIdentityV1; reason: CreativeRefusalCodeV1 }>
  | Readonly<{ type: 'region-accepted'; binding: CreativeRegionBindingRefV1 }>
  | Readonly<{ type: 'region-invalidated'; acceptanceId: string }>
  | Readonly<{ type: 'accept-started'; candidate: CreativeCandidateIdentityV1; proof: CreativePreservationProofBindingV1 }>
  | Readonly<{ type: 'accept-started'; candidate: CreativeCandidateIdentityV1; evidence: CreativeCandidateAcceptanceEvidenceV1 }>
  | Readonly<{
      type: 'accept-finished';
      candidate: CreativeCandidateIdentityV1;
      outcome: CreativePublicationOutcomeV1;
    }>
  | Readonly<{ type: 'source-changed'; source: CreativeSourceStampV1 }>
  | Readonly<{ type: 'stop' }>;

export type CreativePublicationOutcomeV1 =
  | Readonly<{
      code: 'committed';
      source: CreativeSourceStampV1;
      ownership: CreativeSemanticEditOwnershipV1;
      commandId: string;
      readonly identityRemap?: CreativeOwnedPairPublicationRemapV1;
    }>
  | Readonly<{ code: 'refused'; reason: CreativeRefusalCodeV1 }>
  | Readonly<{ code: 'uncertain' }>;

/** CC9 registers frozen token identities in private WeakMaps. Shape grants nothing. */
export interface CreativeSourceHeadHandleV1 {
  readonly kind: 'creative-source-head-v1';
  readonly token: object;
}
export interface CreativeDisplayedCandidateHandleV1 {
  readonly kind: 'creative-displayed-candidate-v1';
  readonly token: object;
}
export interface CreativeKeepFrameReleaseV1 {
  readonly kind: 'creative-keep-frame-release-v1';
  readonly token: object;
}
export interface CreativeShowCandidateInputV1 {
  /** Null for a whole-photo audition; regional Keep requires the CC2 minted proof. */
  readonly preservationProof: CreativePreservationProofHandleV1 | null;
  readonly head: CreativeSourceHeadHandleV1;
  readonly candidateId: string;
  readonly intentSequence: number;
  readonly previewDocument: Document;
  readonly affectedEffectNodeIds: readonly string[];
  readonly resources: readonly TransientLayerResourceRequestV1[];
  readonly signal: AbortSignal;
}

/** Local host port, never serialized or imported from a UI presentation module. */
export interface CreativeCandidateHostPortV1 {
  captureSourceHead(expectedDocument: Document): CreativeSourceHeadHandleV1 | null;
  sourceHeadIsCurrent(head: CreativeSourceHeadHandleV1): boolean;
  displayedCandidateMatchesDocument(handle: CreativeDisplayedCandidateHandleV1, previewDocument: Document): boolean;
  showCandidate(input: CreativeShowCandidateInputV1): Promise<CreativeDisplayedCandidateHandleV1 | null>;
  displayedCandidateIsCurrent(
    handle: CreativeDisplayedCandidateHandleV1,
    head: CreativeSourceHeadHandleV1,
    candidateId: string,
    intentSequence: number,
  ): boolean;
  releaseForKeep(
    handle: CreativeDisplayedCandidateHandleV1,
    head: CreativeSourceHeadHandleV1,
    candidateId: string,
    intentSequence: number,
  ): CreativeKeepFrameReleaseV1 | null;
  consumeKeepRelease(
    release: CreativeKeepFrameReleaseV1,
    head: CreativeSourceHeadHandleV1,
    candidateId: string,
    intentSequence: number,
  ): boolean;
}

export type CreativeCompileResultV1 =
  | Readonly<{ code: 'compiled'; request: CreativeCompiledRequestV1 }>
  | Readonly<{ code: 'refused'; reason: CreativeRefusalCodeV1 }>;

export interface CreativeCorrectionCompileContextV1 {
  readonly parent: CreativeCandidateRecordV1;
  readonly region: CreativeRegionBindingRefV1;
  readonly ownership: CreativeSemanticEditOwnershipV1;
  readonly source: CreativeSourceStampV1;
}

/** CC4 pure builders; source alpha/resource eligibility is proved by CC2/CC9. */
export interface CreativeInitialDocumentInputV1 {
  readonly sourceDocument: Document;
  readonly intent: CreativeInitialIntentV1;
  readonly sourceLayerId: string;
  readonly ownedEffectId: string;
}
export interface CreativeOwnedPairV1 {
  readonly baseLayerId: string;
  readonly baseEffectId: string;
  readonly correctionLayerId: string;
  readonly correctionEffectId: string;
}
export interface CreativeCorrectionDocumentInputV1 {
  /** Mutually exclusive with retainedInstrument; rebuilds a witnessed, still-speculative parent. */
  readonly provisionalInstrument?: CreativeProvisionalInstrumentV1;
  /** Output IDs only; the attested parent descriptor remains unchanged during first Keep. */
  readonly provisionalInstrumentOutputEffects?: CreativeLightBalanceOwnedEffectsV1;
  /** Existing verified two-sided exposure nodes are retained exactly during a later warmth correction. */
  readonly retainedInstrument?: Readonly<CreativeLightBalanceOwnedEffectsV1 & { readonly intent: CreativeLightBalanceIntentV1 }>;
  /** Exact frozen reference value; omitted only for the legacy .18 initial template. */
  readonly referenceTemperaturePermille?: number;
  /** Together these pin the complete frozen catalog graph; absent only for legacy warm evening. */
  readonly referenceTreatment?: CreativeWholePhotoTreatmentV1;
  readonly referenceOwnedEffectIds?: readonly string[];
  /** Fresh top-layer IDs, ordered like the reference stack with temperature excluded. */
  readonly correctionInheritedEffectIds?: readonly string[];
  readonly referenceDocument: Document;
  readonly currentDocument: Document;
  readonly intent: CreativeCorrectionIntentV1;
  readonly ownership: CreativeOwnedPairV1;
  readonly region: CreativeRegionBindingRefV1;
}
export type CreativeDocumentBuildResultV1 =
  | Readonly<{
      ok: true;
      document: Document;
      sourceLayerId: string;
      correctionLayerId: string | null;
      affectedEffectNodeIds: readonly string[];
    }>
  | Readonly<{ ok: false; code: CreativeRefusalCodeV1 }>;
export interface CreativeTemperatureParametersV1 {
  readonly temperature: number;
  readonly tint: 0;
}

/**
 * Capture when drafting begins; changing the displayed image never retargets text.
 * Explicit region acceptance may fill a null region ID only while every other
 * field still matches. A previous non-null region never rebinds automatically.
 */
export interface CreativeDraftBindingV1 {
  readonly candidateId: string;
  readonly referenceCandidateId: string;
  readonly source: CreativeSourceStampV1;
  readonly intentSequence: number;
  readonly regionAcceptanceId: string | null;
}
export type CreativeActionIdV1 =
  | 'submit-initial'
  | 'submit-correction'
  | 'less'
  | 'more'
  | 'request-region'
  | 'accept-region'
  | 'remove-region'
  | 'compare'
  | 'cancel'
  | 'stop'
  | 'keep';
export interface CreativeActionAvailabilityV1 {
  readonly enabled: boolean;
  readonly reason: CreativeRefusalCodeV1 | null;
}
export interface CreativeSessionViewV1 {
  readonly phase: CreativeSessionPhaseV1;
  readonly displayedBinding: CreativeDraftBindingV1 | null;
  readonly draftBinding: CreativeDraftBindingV1 | null;
  readonly regionStatus: 'none' | 'candidate' | 'accepted' | 'stale';
  /** Distinguishes the claim being checked. Only preserve-complement claims unchanged outside pixels. */
  readonly proofKind: CreativeCandidateAcceptanceEvidenceV1['kind'] | null;
  /** Verification lifecycle for proofKind; this status alone never establishes a preservation claim. */
  readonly preservationStatus: 'not-requested' | 'pending' | 'proven' | 'unverifiable' | 'failed';
  readonly actions: Readonly<Record<CreativeActionIdV1, CreativeActionAvailabilityV1>>;
  readonly refusal: CreativeRefusalCodeV1 | null;
}
export type CreativePresentationIntentV1 =
  | Readonly<{ type: 'submit-initial'; text: string }>
  | Readonly<{ type: 'submit-correction'; text: string; binding: CreativeDraftBindingV1 }>
  | Readonly<{ type: 'less' | 'more' | 'request-region' | 'accept-region' | 'remove-region' | 'compare' | 'keep'; binding: CreativeDraftBindingV1 }>
  | Readonly<{ type: 'cancel' | 'stop' }>;

/** CC2 native pixel evidence; these snapshots never enter session records. */
export interface CreativePreservationFrameV1 {
  readonly role: 'reference' | 'parent' | 'revised' | 'candidate';
  readonly candidateId: string;
  readonly recipeDigest: string;
  readonly source: CreativeSourceStampV1;
  readonly rendererGeneration: number;
  readonly pixels: RawTextureSnapshot;
}
export interface CreativePreservationProofBindingV1 {
  readonly candidate: CreativeCandidateIdentityV1;
  readonly recipeDigest: string;
  readonly referenceRecipeDigest: string;
  readonly referenceCandidateId: string;
  readonly parentCandidateId: string;
  readonly regionAcceptanceId: string;
  readonly maskDigest: string;
  readonly rendererGeneration: number;
  readonly proofDigest: string;
}
export interface CreativePreservationInputV1 {
  readonly reference: CreativePreservationFrameV1;
  readonly parent: CreativePreservationFrameV1;
  readonly revised: CreativePreservationFrameV1;
  readonly candidate: CreativePreservationFrameV1;
  readonly region: CreativeAcceptedRegionSnapshotV1;
  readonly binding: CreativePreservationProofBindingV1;
}
export interface CreativePreservationReportV1 {
  readonly code: 'proven' | 'failed' | 'unverifiable';
  readonly protectedSamples: number;
  readonly protectedMismatches: number;
  readonly maxFractionalError: number;
  readonly bound: number;
}
export interface CreativePreservationProofHandleV1 {
  readonly kind: 'creative-preservation-proof-v1';
  readonly token: object;
}
export interface CreativePreservationProofPortV1 {
  provePreservation(input: CreativePreservationInputV1): CreativePreservationProofHandleV1 | null;
  resolvePreservationProof(handle: CreativePreservationProofHandleV1): CreativePreservationProofBindingV1 | null;
  preservationProofIsCurrent(handle: CreativePreservationProofHandleV1, binding: CreativePreservationProofBindingV1): boolean;
  revokePreservationProof(handle: CreativePreservationProofHandleV1): void;
  clear(): void;
}
export interface CreativeRegionRegistryPortV1 extends CreativeRegionResolverPortV1 {
  registerRegion(snapshot: CreativeAcceptedRegionSnapshotV1): CreativeRegionProofHandleV1 | null;
  revokeRegion(handle: CreativeRegionProofHandleV1): void;
  clear(): void;
}

/** ADR 0076/0077 catalog. Local mapping belongs exclusively to CC4. */
export type CreativeDirectionIdV1 = 'warm-color' | 'tonal-contrast' | 'soft-detail';
export type CreativeCandidateTemplateIdV1 =
  | 'temperature-v1' | 'exposure-v1' | 'exposure-temperature-v1' | 'light-balance-v1'
  | CreativeDirectionIdV1;
export type CreativeTypedCandidateV1 =
  | Readonly<{ templateId: 'temperature-v1'; temperaturePermille: number }>
  | Readonly<{ templateId: 'exposure-v1'; exposureMilliEv: number }>
  | Readonly<{ templateId: 'exposure-temperature-v1'; exposureMilliEv: number; temperaturePermille: number }>
  | Readonly<{ templateId: 'light-balance-v1'; balanceMillistops: number; liftMillistops: number }>
  | Readonly<{ templateId: CreativeDirectionIdV1 }>;
export interface CreativeLightBalanceIntentV1 extends CreativeCorrectionBindingV1 {
  readonly kind: 'light-balance';
  readonly target: 'both-regions';
  readonly balanceMillistops: number;
  readonly liftMillistops: number;
}

/** Named image parts describe an admission; possession does not grant egress. */
export interface CreativePlanningImagePartV1 {
  readonly partId: string;
  readonly role: 'current' | 'reference' | 'candidate';
  readonly candidateId: string | null;
  readonly digest: string;
  readonly width: number;
  readonly height: number;
}
export interface CreativePlanningRequestV1 {
  readonly version: 'creative-planning-request-v1';
  readonly mode: 'initial' | 'correction';
  readonly requestId: string;
  readonly sessionId: string;
  readonly source: CreativeSourceStampV1;
  readonly referenceCandidateId: string | null;
  readonly parentCandidateId: string | null;
  readonly regionAcceptanceId: string | null;
  readonly intentRevision: number;
  readonly sequence: number;
  readonly admissionDigest: string;
  readonly goal: string;
  readonly allowedTemplates: readonly CreativeCandidateTemplateIdV1[];
  readonly maxCandidates: 1 | 2 | 3;
  readonly scope: 'whole-photo' | 'region' | 'both-regions';
  readonly images: readonly CreativePlanningImagePartV1[];
}
export interface CreativeCandidateProposalV1 {
  readonly version: 'creative-candidates-v1';
  readonly requestId: string;
  readonly candidates: readonly CreativeTypedCandidateV1[];
}
export interface CreativePlanningPortV1 {
  /** Exactly one explicitly admitted outbound request; response remains untrusted. */
  requestCandidates(request: CreativePlanningRequestV1, signal: AbortSignal): Promise<unknown>;
}
export interface CreativeCritiqueClauseV1 {
  readonly clauseId: string;
  readonly text: string;
}
export interface CreativeCritiqueRequestV1 {
  readonly version: 'creative-critique-request-v1';
  readonly requestId: string;
  readonly sessionId: string;
  readonly source: CreativeSourceStampV1;
  readonly referenceCandidateId: string;
  readonly candidateId: string;
  readonly intentRevision: number;
  readonly sequence: number;
  readonly admissionDigest: string;
  readonly clauses: readonly CreativeCritiqueClauseV1[];
  readonly images: readonly CreativePlanningImagePartV1[];
}
export interface CreativeCritiqueJudgmentV1 {
  readonly clauseId: string;
  readonly verdict: 'supports' | 'tradeoff' | 'uncertain';
  readonly observation: string;
}
export interface CreativeCritiqueReplyV1 {
  readonly version: 'creative-critique-v1';
  readonly requestId: string;
  readonly judgments: readonly CreativeCritiqueJudgmentV1[];
}
export interface CreativeCritiquePortV1 {
  /** Separate explicit comparative review; never an automatic planning follow-up. */
  requestCritique(request: CreativeCritiqueRequestV1, signal: AbortSignal): Promise<unknown>;
}

/** ADR 0078 local reference admission. Blob/decoder handles are ephemeral only. */
export type CreativeReferenceFieldV1 = 'temperature';
export type CreativeReferenceProvenanceV1 =
  | Readonly<{ kind: 'same-document-candidate'; candidateId: string; source: CreativeSourceStampV1; field: CreativeReferenceFieldV1 }>
  | Readonly<{ kind: 'local-image'; referenceId: string; digest: string }>;
export interface CreativeLocalReferenceV1 {
  readonly id: string;
  readonly generation: number;
  readonly sha256: string;
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly decodedByteLength: number;
  readonly mime: 'image/png' | 'image/jpeg' | 'image/webp';
}
export interface CreativeReferenceAdmissionInputV1 {
  readonly referenceId: string;
  readonly generation: number;
  readonly blob: Blob;
  readonly signal: AbortSignal;
  readonly isCurrent: () => boolean;
}
export interface CreativeReferenceDecodeResultV1 {
  readonly width: number;
  readonly height: number;
  readonly release: () => void;
}
export interface CreativeReferenceAdmissionPortV1 {
  /** Inspect bounded headers before decoding; decoded dimensions must agree. */
  inspect(blob: Blob): Promise<Readonly<{ width: number; height: number }>>;
  decode(blob: Blob, signal: AbortSignal): Promise<CreativeReferenceDecodeResultV1>;
  digest(blob: Blob): Promise<string>;
}
export type CreativeReferenceAdmissionResultV1 =
  | Readonly<{ code: 'admitted'; reference: CreativeLocalReferenceV1; release: () => void }>
  | Readonly<{ code: 'refused'; reason: CreativeRefusalCodeV1 }>;
export interface CreativeProjectExampleV1 {
  readonly version: 'creative-project-example-v1';
  readonly id: string;
  /** Every saved example is an explicit project reference. */
  readonly projectId: string;
  /** Null after Assignment deletion detaches a retained project example. */
  readonly assignmentId: string | null;
  readonly sourceDigest: string;
  readonly sourceGeneration: number;
  readonly candidateId: string;
  readonly treatment: CreativeTypedCandidateV1;
  readonly previewDigest: string;
  readonly createdAt: number;
}
export interface CreativeMemoryEventV1 {
  readonly version: 'creative-memory-event-v1';
  readonly eventId: string;
  readonly exampleId: string;
  readonly settlementId: string;
  readonly comparedProperty: CreativeReferenceFieldV1;
  readonly verdict: 'support' | 'contradiction' | 'revoked';
  readonly sourceDigest: string;
  readonly createdAt: number;
}

export interface CreativeMemoryProjectionV1 {
  readonly property: CreativeReferenceFieldV1;
  readonly supportingSources: number;
  readonly contradictingSources: number;
  readonly exampleIds: readonly string[];
}

export type CreativePlanningFailureCodeV1 = 'invalid-request' | 'invalid-response' | 'stale-request' | 'cancelled' | 'provider-unavailable' | 'insufficient-alternatives';
export type CreativePlanningResultV1 =
  | Readonly<{ code: 'proposed'; proposal: CreativeCandidateProposalV1 }>
  | Readonly<{ code: 'refused'; reason: CreativePlanningFailureCodeV1 }>;
export type CreativeCritiqueResultV1 =
  | Readonly<{ code: 'reviewed'; reply: CreativeCritiqueReplyV1 }>
  | Readonly<{ code: 'refused'; reason: CreativePlanningFailureCodeV1 }>;
/** Host attests current owned-pair lineage; stale source stamps alone cannot. */
export interface CreativeReferenceBorrowPortV1 {
  resolveBorrowSource(candidateId: string, context: CreativeCorrectionCompileContextV1): CreativeCandidateRecordV1 | null;
  readTemperature(candidate: CreativeCandidateRecordV1): number | null;
}

export interface CreativeInstrumentDocumentInputV1 {
  readonly referenceTemperaturePermille?: number;
  /** Together these pin the complete frozen catalog graph; absent only for legacy warm evening. */
  readonly referenceTreatment?: CreativeWholePhotoTreatmentV1;
  readonly referenceOwnedEffectIds?: readonly string[];
  /** Fresh top-layer IDs, ordered like the reference stack with temperature excluded. */
  readonly correctionInheritedEffectIds?: readonly string[];
  readonly referenceDocument: Document;
  readonly currentDocument: Document;
  readonly intent: CreativeLightBalanceIntentV1;
  readonly ownership: CreativeOwnedPairV1;
  readonly region: CreativeRegionBindingRefV1;
  readonly insideExposureEffectId: string;
  readonly outsideExposureEffectId: string;
  /** Preserve the current accepted regional temperature while changing light. */
  readonly temperaturePermille: number;
}
export interface CreativeDirectionDocumentInputV1 {
  readonly sourceDocument: Document;
  readonly directionId: CreativeDirectionIdV1;
  readonly sourceLayerId: string;
  readonly ownedEffectId: string;
}
export interface CreativeTypedCandidateDocumentInputV1 {
  readonly sourceDocument: Document;
  readonly treatment: CreativeTypedCandidateV1;
  readonly sourceLayerId: string;
  readonly ownedEffectIds: readonly string[];
}

/** ADR 0079: finite, enumerated reviewed series; no selectors or future files. */
export interface CreativeSeriesNeutralPatchV1 {
  readonly documentRefId: string;
  readonly headTileId: string;
  readonly rect: Readonly<{ x: number; y: number; width: number; height: number }>;
}
export interface CreativeSeriesGroupV1 {
  readonly id: string;
  readonly anchorRefId: string;
  readonly targetRefIds: readonly string[];
}
export interface CreativeSeriesIntentV1 {
  readonly version: 'creative-series-intent-v1';
  readonly id: string;
  readonly projectId: string;
  readonly revision: number;
  readonly canaryRefId: string;
  readonly groups: readonly CreativeSeriesGroupV1[];
  readonly excludedRefIds: readonly string[];
  readonly preserveMoodRefIds: readonly string[];
  readonly neutralPatches: readonly CreativeSeriesNeutralPatchV1[];
}
export interface CreativeSeriesTargetHeadV1 {
  readonly documentRefId: string;
  readonly headTileId: string;
  readonly snapshotRevision: number;
  readonly groupId: string;
  readonly anchorRefId: string;
}
export type CreativeSeriesExceptionCodeV1 =
  | 'insufficient-samples' | 'exposure-out-of-range' | 'neutral-patch-unavailable'
  | 'neutral-candidate-unavailable' | 'clipping-increased' | 'source-drift'
  | 'unsupported-source' | 'preservation-unverifiable';
export type CreativeSeriesTargetDecisionV1 =
  | Readonly<CreativeSeriesTargetHeadV1 & {
      disposition: 'candidate'; exposureMilliEv: number; temperatureOffsetPermille: number;
      candidateDigest: string; proofDigest: string; previewDigest: string;
    }>
  | Readonly<CreativeSeriesTargetHeadV1 & { disposition: 'no-op' | 'excluded' }>
  | Readonly<CreativeSeriesTargetHeadV1 & { disposition: 'exception'; reason: CreativeSeriesExceptionCodeV1 }>;
export interface CreativeSeriesManifestV1 {
  readonly version: 'creative-series-manifest-v1';
  readonly id: string;
  readonly assignmentId: string;
  readonly assignmentDigest: string;
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly intentDigest: string;
  readonly canaryRefId: string;
  readonly targets: readonly CreativeSeriesTargetDecisionV1[];
}
export interface CreativeSeriesAcceptanceV1 {
  readonly manifestDigest: string;
  readonly selectedTargetIds: readonly string[];
  readonly selectedCount: number;
}
export interface CreativeSeriesExecutionPortV1 {
  /** This descriptor is inert; CC9 requires its separate one-use local grant. */
  executeManifest(manifest: CreativeSeriesManifestV1, acceptance: CreativeSeriesAcceptanceV1, signal: AbortSignal): Promise<void>;
}

/** First publication may replace speculative IDs once, under CC9's exact witness. */
export interface CreativeOwnedPairPublicationRemapV1 {
  readonly candidateId: string;
  readonly from: CreativeOwnedPairV1;
  readonly to: CreativeOwnedPairV1;
  /** Exact ordered slot remap for first pair publication, including inherited and exposure nodes. */
  readonly ownedEffects?: Readonly<{ from: readonly CreativeOwnedEffectSlotV1[]; to: readonly CreativeOwnedEffectSlotV1[] }>;
}
export interface CreativeRetainedDirectionV1 {
  readonly candidateId: string;
  readonly referenceCandidateId: string;
  readonly parentCandidateId: string;
  readonly directionId: CreativeDirectionIdV1;
  readonly sequence: number;
}
export interface CreativeRetainedDirectionsStateV1 {
  readonly referenceCandidateId: string;
  readonly items: readonly CreativeRetainedDirectionV1[];
  readonly selectedCandidateId: string | null;
}
export type CreativeRetainedDirectionsEventV1 =
  | Readonly<{ type: 'retain'; direction: CreativeRetainedDirectionV1 }>
  | Readonly<{ type: 'remove'; candidateId: string }>
  | Readonly<{ type: 'select'; candidateId: string }>;

/** Whole-photo values are an exact accepted catalog, never an operation bag. */
export type CreativeWholePhotoTreatmentV1 = Exclude<CreativeTypedCandidateV1, { readonly templateId: 'light-balance-v1' }>;
export interface CreativeWholePhotoIntentV1 {
  readonly kind: 'whole-photo';
  readonly treatment: CreativeWholePhotoTreatmentV1;
}
export type CreativeOwnedEffectRoleV1 =
  | 'whole-photo-temperature' | 'whole-photo-exposure' | 'whole-photo-contrast' | 'whole-photo-clarity'
  | 'region-temperature' | 'inside-exposure' | 'outside-exposure';
export interface CreativeOwnedEffectSlotV1 {
  readonly role: CreativeOwnedEffectRoleV1;
  readonly layerId: string;
  readonly effectId: string;
}
export interface CreativeWholePhotoExactEvidenceV1 {
  readonly kind: 'whole-photo-exact';
  readonly candidate: CreativeCandidateIdentityV1;
  readonly recipeDigest: string;
  readonly source: CreativeSourceStampV1;
  readonly rendererGeneration: number;
}
export type CreativeCandidateAcceptanceEvidenceV1 =
  | CreativeWholePhotoExactEvidenceV1
  | Readonly<{ kind: 'preserve-complement'; proof: CreativePreservationProofBindingV1 }>
  | Readonly<{ kind: 'two-region-composition'; proof: CreativeTwoRegionCompositionBindingV1 }>;
export interface CreativeTwoRegionCompositionBindingV1 {
  readonly candidate: CreativeCandidateIdentityV1;
  readonly recipeDigest: string;
  readonly referenceCandidateId: string;
  readonly referenceRecipeDigest: string;
  readonly parentCandidateId: string;
  readonly regionAcceptanceId: string;
  readonly maskDigest: string;
  readonly insideRecipeDigest: string;
  readonly outsideRecipeDigest: string;
  readonly rendererGeneration: number;
  readonly proofDigest: string;
}
export interface CreativeTwoRegionCompositionHandleV1 {
  readonly kind: 'creative-two-region-composition-v1';
  readonly token: object;
}
/** Host-local prepared values cannot arrive through a presentation/provider intent. */
export interface CreativePreparedCandidateV1 {
  readonly candidate: CreativeCandidateRecordV1;
  readonly document: Document;
  readonly head: CreativeSourceHeadHandleV1;
  readonly affectedEffectNodeIds: readonly string[];
  readonly resources: readonly TransientLayerResourceRequestV1[];
}
export type CreativePreparedAcceptanceV1 =
  | Readonly<{ evidence: CreativeWholePhotoExactEvidenceV1; handle: null }>
  | Readonly<{ evidence: Extract<CreativeCandidateAcceptanceEvidenceV1, { readonly kind: 'preserve-complement' }>; handle: CreativePreservationProofHandleV1 }>
  | Readonly<{ evidence: Extract<CreativeCandidateAcceptanceEvidenceV1, { readonly kind: 'two-region-composition' }>; handle: CreativeTwoRegionCompositionHandleV1 }>;

export interface CreativeLightBalanceOwnedEffectsV1 {
  readonly insideExposureEffectId: string;
  readonly outsideExposureEffectId: string;
}
export interface CreativeSeriesDocumentInputV1 {
  readonly sourceDocument: Document;
  readonly sourceLayerId: string;
  readonly treatment: Extract<CreativeTypedCandidateV1, { readonly templateId: 'exposure-temperature-v1' }>;
  readonly ownedEffectIds: readonly [string, string];
  readonly ownedAdjustmentLayerIds: readonly [string, string];
}
export type CreativeCompositionFrameV1 = Readonly<Omit<CreativePreservationFrameV1, 'role'> & {
  role: 'reference' | 'inside' | 'outside' | 'candidate';
}>;
export interface CreativeTwoRegionCompositionInputV1 {
  readonly reference: CreativeCompositionFrameV1;
  readonly inside: CreativeCompositionFrameV1;
  readonly outside: CreativeCompositionFrameV1;
  readonly candidate: CreativeCompositionFrameV1;
  readonly region: CreativeAcceptedRegionSnapshotV1;
  readonly binding: CreativeTwoRegionCompositionBindingV1;
}
export interface CreativeTwoRegionCompositionPortV1 {
  proveComposition(input: CreativeTwoRegionCompositionInputV1): CreativeTwoRegionCompositionHandleV1 | null;
  resolveCompositionProof(handle: CreativeTwoRegionCompositionHandleV1): CreativeTwoRegionCompositionBindingV1 | null;
  compositionProofIsCurrent(handle: CreativeTwoRegionCompositionHandleV1, binding: CreativeTwoRegionCompositionBindingV1): boolean;
  revokeCompositionProof(handle: CreativeTwoRegionCompositionHandleV1): void;
  clear(): void;
}
export interface CreativeCoordinatorHostV1 extends Pick<CreativeCandidateHostPortV1, 'sourceHeadIsCurrent' | 'showCandidate' | 'displayedCandidateIsCurrent'> {
  /** Bind retained exact evidence only after checking the newly displayed frame and unchanged source head. */
  bindWholePhotoEvidence(frame: CreativeDisplayedCandidateHandleV1, evidence: CreativeWholePhotoExactEvidenceV1): boolean;
  bindPreservationProof(frame: CreativeDisplayedCandidateHandleV1, proof: CreativePreservationProofHandleV1): boolean;
  bindCompositionProof(frame: CreativeDisplayedCandidateHandleV1, proof: CreativeTwoRegionCompositionHandleV1): boolean;
  clear(): boolean;
  recoveryRequired(): boolean;
}
export interface CreativeSessionCoordinatorPortsV1 {
  readonly initialState: CreativeSessionStateV1;
  readonly host: CreativeCoordinatorHostV1;
  readonly prepare: (state: CreativeSessionStateV1, identity: CreativeCandidateIdentityV1, intent: CreativeIntentV1, signal: AbortSignal) => Promise<CreativePreparedCandidateV1 | CreativeRefusalCodeV1>;
  readonly prove: (prepared: CreativePreparedCandidateV1, frame: CreativeDisplayedCandidateHandleV1, signal: AbortSignal) => Promise<CreativePreparedAcceptanceV1 | null>;
  readonly publish: (prepared: CreativePreparedCandidateV1, frame: CreativeDisplayedCandidateHandleV1, acceptance: CreativePreparedAcceptanceV1, signal: AbortSignal) => Promise<CreativePublicationOutcomeV1>;
}
export interface CreativeSessionCoordinatorV1 {
  getState(): CreativeSessionStateV1;
  getView(): CreativeSessionViewV1;
  subscribe(listener: () => void): () => void;
  request(intent: CreativeIntentV1, text: string): Promise<boolean>;
  /** Restore the retained uncommitted candidate with live proof/head rechecks; serialized with request and Keep. */
  redisplay(): Promise<boolean>;
  /** Trusted native-store observer only; invalidates pending work and records source drift. */
  invalidateSource(source: CreativeSourceStampV1): void;
  acceptRegion(binding: CreativeRegionBindingRefV1): boolean;
  removeRegion(): void;
  keep(binding: CreativeDraftBindingV1): Promise<boolean>;
  stop(): void;
  dispose(): void;
}
/** Advanced actions carry closed scalars or locally registered IDs, never Documents. */
export type CreativeAdvancedPresentationIntentV1 =
  | Readonly<{ type: 'change-light-balance'; binding: CreativeDraftBindingV1; balanceMillistops: number; liftMillistops: number }>
  | Readonly<{ type: 'select-direction'; binding: CreativeDraftBindingV1; directionId: CreativeDirectionIdV1 }>
  | Readonly<{ type: 'select-planned-candidate'; binding: CreativeDraftBindingV1 | null; requestId: string; candidateIndex: number }>
  | Readonly<{ type: 'plan-candidates'; binding: CreativeDraftBindingV1 | null; text: string }>
  | Readonly<{ type: 'review-result'; binding: CreativeDraftBindingV1; clauses: readonly CreativeCritiqueClauseV1[] }>
  | Readonly<{ type: 'borrow-temperature'; binding: CreativeDraftBindingV1; candidateId: string }>
  | Readonly<{ type: 'remove-local-reference' }>
  | Readonly<{ type: 'save-example'; binding: CreativeDraftBindingV1; projectId: string }>
  | Readonly<{ type: 'use-saved-example' | 'delete-saved-example'; projectId: string; exampleId: string }>;
export interface CreativeCanvasSessionControllerV1 {
  getView(): CreativeSessionViewV1;
  subscribe(listener: () => void): () => void;
  dispatch(intent: CreativePresentationIntentV1 | CreativeAdvancedPresentationIntentV1): Promise<boolean>;
  /** Explicit file-picker transport, separate from serializable command intents. */
  selectLocalReference(blob: Blob): Promise<boolean>;
  dispose(): void;
}

/** Native two-region composition evaluation; outside samples are compared to the supplied outside recipe. */
export interface CreativeTwoRegionCompositionReportV1 {
  readonly code: 'proven' | 'failed' | 'unverifiable';
  readonly comparedSamples: number;
  readonly outsideSamples: number;
  readonly outsideMismatches: number;
  readonly maxError: number;
  readonly bound: number;
}

/** Replaces only a witnessed base-only whole-photo Keep; never accepts a regional pair. */
export interface CreativeWholePhotoContinuationDocumentInputV1 {
  readonly sourceDocument: Document;
  readonly currentDocument: Document;
  readonly expectedCurrentDocument: Document;
  readonly sourceLayerId: string;
  readonly treatment: CreativeWholePhotoTreatmentV1;
  readonly ownedEffectIds: readonly string[];
  readonly priorTreatment: CreativeWholePhotoTreatmentV1;
  readonly priorOwnedEffectIds: readonly string[];
}

/** Inert closed parent recipe; a private host witness is separately required at publication. */
export interface CreativeProvisionalInstrumentV1 extends CreativeLightBalanceOwnedEffectsV1 {
  readonly parentCandidate: CreativeCandidateIdentityV1;
  readonly parentRecipeDigest: string;
  readonly intent: CreativeLightBalanceIntentV1;
  readonly temperaturePermille: number;
  readonly ownership: CreativeOwnedPairV1;
  readonly inheritedEffectIds: readonly string[];
}
/** Minted only for an actually displayed parent; a child display does not invalidate this lineage witness. */
export interface CreativeProvisionalInstrumentParentHandleV1 {
  readonly kind: 'creative-provisional-instrument-parent-v1';
  readonly token: object;
}
export interface CreativeProvisionalInstrumentParentPortV1 {
  resolveProvisionalInstrumentParent(handle: CreativeProvisionalInstrumentParentHandleV1): CreativeProvisionalInstrumentV1 | null;
  /** Recheck before and after resource allocation against the unchanged actual source head. */
  provisionalInstrumentParentIsCurrent(handle: CreativeProvisionalInstrumentParentHandleV1, binding: CreativeProvisionalInstrumentV1, head: CreativeSourceHeadHandleV1): boolean;
}
