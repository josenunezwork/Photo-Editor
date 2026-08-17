/** Local-only, bounded Creative Studio persistence. */
import {
  canonicalCreativeStudioArtifactV1,
  digestCreativeStudioArtifactV1,
  parseBrandPolicyV1,
  parseCreativeDirectionV1,
  parseCreativeStudioBriefV1,
  parseReferenceBoardV1,
  parseCreativeStudioSessionV1,
  parseDesignCandidateArtifactV1,
  parseDesignCandidateSpecV1,
  parseDesignCritiqueV1,
  parseStudioReceiptV1,
  parseStudioTaskGraphV1,
  parseStudioDecisionV1,
  transitionCreativeStudioSessionV1,
  type CreativeStudioSessionV1,
  type ReferenceBoardItemV1,
  type StudioDigest,
} from '../contracts';
import { createAutomationIdbEnvelope, idbRequestResult, type AutomationIdbEnvelope } from '../../core/idb';
import { readDenseDataArray, readExactDataRecord } from '../../core/exactData';

export const CREATIVE_STUDIO_DB_NAME = 'gimpshop-creative-studio';
/**
 * Pre-release, non-destructive schema cutover. Studio was never shipped, but
 * V1 development rows use an incompatible session/candidate grammar. V2 uses
 * fresh stores and leaves every V1 store untouched for explicit rollback or
 * manual cleanup; Phase 1 code can neither read nor silently accept V1 rows.
 */
export const CREATIVE_STUDIO_DB_VERSION = 2;
export const CREATIVE_STUDIO_SESSIONS_STORE = 'sessions-v2';
export const CREATIVE_STUDIO_ARTIFACTS_STORE = 'artifacts-v2';
export const CREATIVE_STUDIO_REFERENCES_STORE = 'references-v2';
export const CREATIVE_STUDIO_PREVIEWS_STORE = 'previews-v2';
export const CREATIVE_STUDIO_STORAGE_POLICY = Object.freeze({ maxSessions: 20, maxArtifactsPerSession: 64, maxArtifacts: 512, maxArtifactCanonicalBytes: 64 * 1_024, maxArtifactCanonicalBytesTotal: 4 * 1_024 * 1_024, maxPreviewsPerSession: 8, maxPreviews: 64, maxReferencesPerSession: 24, maxReferences: 480 });
export const CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1 = Object.freeze({
  'creative-studio-brief': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'objective', 'audience', 'deliverable', 'hierarchy', 'requiredCopy', 'constraints', 'acceptanceCriteria']) }),
  'brand-policy': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'summary', 'allowedColors', 'allowedFontFamilies', 'rules']) }),
  'reference-board': Object.freeze({ store: 'references', fields: Object.freeze(['digest', 'role', 'width', 'height']) }),
  'creative-direction': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'direction', 'rationale', 'hierarchy', 'referenceDigests']) }),
  'design-candidate-spec': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'source', 'directionDigest', 'canvasWidth', 'canvasHeight', 'elements']) }),
  'design-candidate-artifact': Object.freeze({ store: 'previews', fields: Object.freeze(['version', 'kind', 'candidateDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength']) }),
  'design-critique': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'role', 'candidateDigest', 'disposition', 'rationale', 'evidence']) }),
  'studio-task-graph': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'tasks']) }),
  'studio-decision': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'candidateDigest', 'rationale', 'accepted']) }),
  'studio-receipt': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'briefDigest', 'source', 'candidateDigest', 'previewDigest', 'decisionDigest', 'outcome']) }),
  'creative-studio-session': Object.freeze({ store: 'sessions', fields: Object.freeze(['version', 'kind', 'phase', 'briefDigest', 'source', 'generation', 'candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest']) }),
} as const);
const DIGEST = /^[a-f0-9]{64}$/u;
const INCARNATION = /^[a-f0-9]{32}$/u;
const REDACTED_REFERENCE_SUMMARY = 'stored locally';
const mintedSessionIncarnations = new Set<string>();
type GenericArtifactKind = {
  [Kind in keyof typeof CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1]:
    (typeof CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1)[Kind]['store'] extends 'artifacts' ? Kind : never;
}[keyof typeof CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1];
const GENERIC_ARTIFACT_FIELD_PROJECTIONS: Readonly<Record<GenericArtifactKind, (value: unknown) => unknown | null>> = Object.freeze({
  'creative-studio-brief': parseCreativeStudioBriefV1,
  'brand-policy': parseBrandPolicyV1,
  'creative-direction': parseCreativeDirectionV1,
  'design-candidate-spec': parseDesignCandidateSpecV1,
  'design-critique': parseDesignCritiqueV1,
  'studio-task-graph': parseStudioTaskGraphV1,
  'studio-decision': parseStudioDecisionV1,
  'studio-receipt': parseStudioReceiptV1,
});

export interface CreativeStudioDatabaseOptions {
  readonly databaseName?: string;
  readonly indexedDb?: IDBFactory;
  readonly openTimeoutMs?: number;
  readonly now?: () => number;
  readonly openDatabase?: (name: string, version: number) => IDBOpenDBRequest;
  /** Narrow test/host seam; it owns transport mechanics, never Studio policy. */
  readonly idbEnvelope?: AutomationIdbEnvelope;
  /** Narrow request seam for deterministic IndexedDB request-failure tests. */
  readonly idbRequestResult?: <T>(request: IDBRequest<T>, failureMessage: string) => Promise<T>;
}
export type CreativeStudioPersistence = 'persistent' | 'ephemeral';
type StudioSessionIncarnation = string;
export interface StudioSessionWriteCapabilityV1 { readonly sessionKey: StudioDigest; }
export type StudioSaveResult = Readonly<{ status: 'created' | 'existing' | 'conflict' | 'invalid' | 'quota-exceeded' | 'unavailable' | 'failed'; persistence: CreativeStudioPersistence }>;
export type StudioArtifactReadResult = Readonly<{ status: 'loaded' | 'missing' | 'corrupt' | 'unavailable'; artifact: unknown | null; persistence: CreativeStudioPersistence }>;
export interface StudioSessionSnapshotV1 { readonly sessionKey: StudioDigest; readonly version: number; readonly session: CreativeStudioSessionV1; readonly createdAt: number; readonly updatedAt: number; }
export interface StudioListSessionsResultV1 { readonly status: 'listed' | 'unavailable'; readonly sessions: readonly StudioSessionSnapshotV1[]; readonly corruptCount: number; readonly overflowCount: number; readonly persistence: CreativeStudioPersistence; }
interface LineageProof { readonly digest: StudioDigest; readonly proofDigest: StudioDigest; }
interface SessionRow extends StudioSessionSnapshotV1 { readonly kind: 'creative-studio-session-row-v2'; readonly incarnation: StudioSessionIncarnation; readonly referenceProofs: readonly LineageProof[]; readonly previewProofs: readonly LineageProof[]; }
interface ArtifactRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly sessionIncarnation: StudioSessionIncarnation; readonly generation: number; readonly digest: StudioDigest; readonly canonical: string; readonly createdAt: number; }
/** Metadata only. ADR 0035 does not authorize durable reference pixels. */
interface ReferenceMetadata { readonly digest: StudioDigest; readonly role: ReferenceBoardItemV1['role']; readonly width: number; readonly height: number; }
interface ReferenceRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly sessionIncarnation: StudioSessionIncarnation; readonly generation: number; readonly digest: StudioDigest; readonly proofDigest: StudioDigest; readonly proofCanonical: string; readonly references: readonly ReferenceMetadata[]; readonly createdAt: number; }
interface PreviewRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly sessionIncarnation: StudioSessionIncarnation; readonly generation: number; readonly digest: StudioDigest; readonly artifactDigest: StudioDigest; readonly artifactCanonical: string; readonly metadata: unknown; readonly createdAt: number; }
interface SessionStorageSnapshot { readonly parent: unknown; readonly artifacts: readonly unknown[]; readonly references: readonly unknown[]; readonly previews: readonly unknown[]; }
interface SessionCapabilityBinding { readonly sessionKey: StudioDigest; readonly incarnation: StudioSessionIncarnation; }

function validKey(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function validIncarnation(value: unknown): value is StudioSessionIncarnation { return typeof value === 'string' && INCARNATION.test(value); }
function validTime(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function compositeKey(value: unknown, sessionKey: StudioDigest, digest: StudioDigest): [StudioDigest, StudioDigest] | null {
  const values = readDenseDataArray(value, 2);
  return values?.length === 2 && values[0] === sessionKey && values[1] === digest ? [sessionKey, digest] : null;
}
function lineageProofs(value: unknown, max: number): readonly LineageProof[] | null {
  const values = readDenseDataArray(value, max); if (!values) return null;
  const proofs: LineageProof[] = [];
  for (const value of values) {
    const proof = readExactDataRecord(value, { required: ['digest', 'proofDigest'] });
    if (!proof || !validKey(proof.digest) || !validKey(proof.proofDigest) || proofs.some((entry) => entry.digest === proof.digest)) return null;
    proofs.push(Object.freeze({ digest: proof.digest, proofDigest: proof.proofDigest }));
  }
  return Object.freeze(proofs);
}
function row(value: unknown): SessionRow | null {
  const candidate = readExactDataRecord(value, { required: ['kind', 'sessionKey', 'incarnation', 'version', 'session', 'referenceProofs', 'previewProofs', 'createdAt', 'updatedAt'] });
  const session = candidate && parseCreativeStudioSessionV1(candidate.session);
  const referenceProofs = candidate && lineageProofs(candidate.referenceProofs, CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession);
  const previewProofs = candidate && lineageProofs(candidate.previewProofs, CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession);
  return candidate && candidate.kind === 'creative-studio-session-row-v2' && validKey(candidate.sessionKey) && validIncarnation(candidate.incarnation) && typeof candidate.version === 'number' && Number.isSafeInteger(candidate.version) && candidate.version >= 1 && validTime(candidate.createdAt) && validTime(candidate.updatedAt) && session && session.phase !== 'published' && referenceProofs && previewProofs
    ? Object.freeze({ kind: 'creative-studio-session-row-v2', sessionKey: candidate.sessionKey, incarnation: candidate.incarnation, version: candidate.version, session, referenceProofs, previewProofs, createdAt: candidate.createdAt, updatedAt: candidate.updatedAt }) : null;
}
/**
 * Each parser projects only the semantic fields named by the matrix above.
 * No string-content heuristic participates in admission: prose stays prose,
 * while kinds with an image-capable field grammar have no generic-store path.
 */
function artifact(value: unknown): unknown | null {
  for (const project of Object.values(GENERIC_ARTIFACT_FIELD_PROJECTIONS)) {
    const parsed = project(value);
    if (parsed && parseStudioReceiptV1(parsed)?.outcome !== 'published') return parsed;
  }
  return null;
}
function storedArtifactRow(value: unknown): ArtifactRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'sessionIncarnation', 'generation', 'digest', 'canonical', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validIncarnation(candidate.sessionIncarnation) || !validTime(candidate.generation) || !validKey(candidate.digest) || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || typeof candidate.canonical !== 'string' || !validTime(candidate.createdAt)) return null;
  try {
    const parsed = JSON.parse(candidate.canonical) as unknown;
    if (!artifact(parsed) || canonicalCreativeStudioArtifactV1(parsed) !== candidate.canonical) return null;
  } catch { return null; }
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, sessionIncarnation: candidate.sessionIncarnation, generation: candidate.generation, digest: candidate.digest, canonical: candidate.canonical, createdAt: candidate.createdAt });
}
function storedReferenceRow(value: unknown): ReferenceRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'sessionIncarnation', 'generation', 'digest', 'proofDigest', 'proofCanonical', 'references', 'createdAt'] });
  const values = candidate && readDenseDataArray(candidate.references, CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession);
  if (!candidate || !validKey(candidate.sessionKey) || !validIncarnation(candidate.sessionIncarnation) || !validTime(candidate.generation) || !validKey(candidate.digest) || !validKey(candidate.proofDigest) || typeof candidate.proofCanonical !== 'string' || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt) || !values) return null;
  const references: ReferenceMetadata[] = [];
  for (const value of values) {
    const reference = readExactDataRecord(value, { required: ['digest', 'role', 'width', 'height'] });
    const parsed = reference && parseReferenceMetadata({ ...reference, summary: 'stored locally' });
    if (!parsed || references.some((current) => current.digest === parsed.digest)) return null;
    references.push(Object.freeze({ digest: parsed.digest, role: parsed.role, width: parsed.width, height: parsed.height }));
  }
  try {
    const proof = parseReferenceBoardV1(JSON.parse(candidate.proofCanonical) as unknown);
    if (!proof || canonicalCreativeStudioArtifactV1(proof) !== candidate.proofCanonical || proof.references.length !== references.length || proof.references.some((reference, index) => reference.summary !== REDACTED_REFERENCE_SUMMARY || reference.digest !== references[index]?.digest || reference.role !== references[index]?.role || reference.width !== references[index]?.width || reference.height !== references[index]?.height)) return null;
  } catch { return null; }
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, sessionIncarnation: candidate.sessionIncarnation, generation: candidate.generation, digest: candidate.digest, proofDigest: candidate.proofDigest, proofCanonical: candidate.proofCanonical, references: Object.freeze(references), createdAt: candidate.createdAt });
}
function storedPreviewRow(value: unknown): PreviewRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'sessionIncarnation', 'generation', 'digest', 'artifactDigest', 'artifactCanonical', 'metadata', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validIncarnation(candidate.sessionIncarnation) || !validTime(candidate.generation) || !validKey(candidate.digest) || !validKey(candidate.artifactDigest) || typeof candidate.artifactCanonical !== 'string' || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt)) return null;
  const metadata = parseDesignCandidateArtifactV1(candidate.metadata);
  if (!metadata || metadata.previewDigest !== candidate.digest || canonicalCreativeStudioArtifactV1(metadata) !== candidate.artifactCanonical) return null;
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, sessionIncarnation: candidate.sessionIncarnation, generation: candidate.generation, digest: candidate.digest, artifactDigest: candidate.artifactDigest, artifactCanonical: candidate.artifactCanonical, metadata, createdAt: candidate.createdAt });
}
function parseReferenceMetadata(value: unknown): ReferenceBoardItemV1 | null {
  const board = parseReferenceBoardV1({ version: 'creative-studio-v1', kind: 'reference-board', references: [value] });
  return board?.references[0] ?? null;
}
function terminal(session: CreativeStudioSessionV1): boolean {
  return session.phase === 'published' || session.phase === 'cancelled' || session.phase === 'failed';
}
function sameSource(left: CreativeStudioSessionV1['source'], right: CreativeStudioSessionV1['source']): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}
function sameSnapshot(left: SessionStorageSnapshot, right: SessionStorageSnapshot): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}
async function verifiedStoredArtifact(value: unknown, digest: StudioDigest, generation: number, incarnation: StudioSessionIncarnation): Promise<unknown | null> {
  const stored = storedArtifactRow(value);
  if (!stored || stored.digest !== digest || stored.generation !== generation || stored.sessionIncarnation !== incarnation) return null;
  try {
    const parsed = JSON.parse(stored.canonical) as unknown;
    return await digestCreativeStudioArtifactV1(parsed) === digest ? parsed : null;
  } catch { return null; }
}
async function verifiedStoredReference(value: unknown, digest: StudioDigest, generation: number, incarnation: StudioSessionIncarnation): Promise<ReferenceRow | null> {
  const stored = storedReferenceRow(value);
  if (!stored || stored.digest !== digest || stored.generation !== generation || stored.sessionIncarnation !== incarnation) return null;
  try {
    const proof = parseReferenceBoardV1(JSON.parse(stored.proofCanonical) as unknown);
    return proof && await digestCreativeStudioArtifactV1(proof) === stored.proofDigest ? stored : null;
  } catch { return null; }
}
async function verifiedStoredPreview(value: unknown, digest: StudioDigest, generation: number, incarnation: StudioSessionIncarnation): Promise<PreviewRow | null> {
  const stored = storedPreviewRow(value);
  if (!stored || stored.digest !== digest || stored.generation !== generation || stored.sessionIncarnation !== incarnation) return null;
  const metadata = parseDesignCandidateArtifactV1(stored.metadata);
  return metadata && await digestCreativeStudioArtifactV1(metadata) === stored.artifactDigest ? stored : null;
}
type ReadRelatedRow = (digest: StudioDigest) => Promise<unknown>;
async function candidateStoredForSession(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  referenceProofs: readonly LineageProof[],
  digest: StudioDigest,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
): Promise<boolean> {
  if (!session.candidateDigests.includes(digest)) return false;
  const parsed = parseDesignCandidateSpecV1(await verifiedStoredArtifact(await readArtifact(digest), digest, session.generation, incarnation));
  return Boolean(parsed && parsed.briefDigest === session.briefDigest && sameSource(parsed.source, session.source) && await candidateDependenciesPersisted(session, incarnation, referenceProofs, parsed, readArtifact, readReference));
}
async function candidateDependenciesPersisted(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  referenceProofs: readonly LineageProof[],
  candidate: NonNullable<ReturnType<typeof parseDesignCandidateSpecV1>>,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
): Promise<boolean> {
  const brief = parseCreativeStudioBriefV1(await verifiedStoredArtifact(await readArtifact(candidate.briefDigest), candidate.briefDigest, session.generation, incarnation));
  const brand = candidate.brandPolicyDigest === null ? null : parseBrandPolicyV1(await verifiedStoredArtifact(await readArtifact(candidate.brandPolicyDigest), candidate.brandPolicyDigest, session.generation, incarnation));
  const direction = parseCreativeDirectionV1(await verifiedStoredArtifact(await readArtifact(candidate.directionDigest), candidate.directionDigest, session.generation, incarnation));
  const references = await verifiedStoredReference(await readReference(candidate.referenceBoardDigest), candidate.referenceBoardDigest, session.generation, incarnation);
  const anchor = referenceProofs.find((proof) => proof.digest === candidate.referenceBoardDigest);
  return Boolean(brief && (candidate.brandPolicyDigest === null || brand) && direction && references && anchor?.proofDigest === references.proofDigest && direction.referenceDigests.every((digest) => references.references.some((reference) => reference.digest === digest)));
}
async function selectedDependenciesPersisted(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  referenceProofs: readonly LineageProof[],
  previewProofs: readonly LineageProof[],
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
  artifactRows: readonly unknown[],
  previewRows: readonly unknown[],
): Promise<boolean> {
  const digest = session.selectedCandidateDigest;
  if (!digest || !await candidateStoredForSession(session, incarnation, referenceProofs, digest, readArtifact, readReference)) return false;
  let acceptedDecision = false;
  for (const value of artifactRows) {
    const stored = storedArtifactRow(value);
    if (!stored || stored.generation !== session.generation || stored.sessionIncarnation !== incarnation) continue;
    const decision = parseStudioDecisionV1(await verifiedStoredArtifact(value, stored.digest, session.generation, incarnation));
    if (decision?.candidateDigest === digest && decision.accepted) acceptedDecision = true;
  }
  let preview: PreviewRow | null = null;
  for (const value of previewRows) {
    const stored = storedPreviewRow(value);
    if (!stored) continue;
    const verified = await verifiedStoredPreview(value, stored.digest, session.generation, incarnation);
    const metadata = verified && parseDesignCandidateArtifactV1(verified.metadata);
    const anchor = verified && previewProofs.find((proof) => proof.digest === verified.digest);
    if (verified && anchor?.proofDigest === verified.artifactDigest && metadata?.candidateDigest === digest && sameSource(metadata.source, session.source)) { preview = verified; break; }
  }
  return acceptedDecision && Boolean(preview);
}
async function anchoredPreviewStoredForCandidate(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  previewProofs: readonly LineageProof[],
  candidateDigest: StudioDigest,
  readPreview: ReadRelatedRow,
): Promise<boolean> {
  for (const proof of previewProofs) {
    const preview = await verifiedStoredPreview(await readPreview(proof.digest), proof.digest, session.generation, incarnation);
    const metadata = preview && parseDesignCandidateArtifactV1(preview.metadata);
    if (preview && preview.artifactDigest === proof.proofDigest && metadata?.candidateDigest === candidateDigest && sameSource(metadata.source, session.source)) return true;
  }
  return false;
}
async function artifactMatchesSession(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  referenceProofs: readonly LineageProof[],
  previewProofs: readonly LineageProof[],
  value: unknown,
  digest: StudioDigest,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
  readPreview: ReadRelatedRow,
): Promise<boolean> {
  const brief = parseCreativeStudioBriefV1(value);
  if (brief) return digest === session.briefDigest;
  const candidate = parseDesignCandidateSpecV1(value);
  if (candidate) return session.candidateDigests.includes(digest) && candidate.briefDigest === session.briefDigest && sameSource(candidate.source, session.source) && await candidateDependenciesPersisted(session, incarnation, referenceProofs, candidate, readArtifact, readReference);
  const critique = parseDesignCritiqueV1(value);
  if (critique) return candidateStoredForSession(session, incarnation, referenceProofs, critique.candidateDigest, readArtifact, readReference);
  const decision = parseStudioDecisionV1(value);
  if (decision) return await candidateStoredForSession(session, incarnation, referenceProofs, decision.candidateDigest, readArtifact, readReference) && (!decision.accepted || await anchoredPreviewStoredForCandidate(session, incarnation, previewProofs, decision.candidateDigest, readPreview));
  const receipt = parseStudioReceiptV1(value);
  if (receipt) {
    if (receipt.outcome === 'published' || receipt.briefDigest !== session.briefDigest || !sameSource(receipt.source, session.source) || !await candidateStoredForSession(session, incarnation, referenceProofs, receipt.candidateDigest, readArtifact, readReference)) return false;
    if ((receipt.outcome === 'selected' && (session.phase !== 'selected' || session.selectedCandidateDigest !== receipt.candidateDigest)) || (receipt.outcome === 'cancelled' && session.phase !== 'cancelled') || (receipt.outcome === 'failed' && session.phase !== 'failed')) return false;
    const decisionValue = parseStudioDecisionV1(await verifiedStoredArtifact(await readArtifact(receipt.decisionDigest), receipt.decisionDigest, session.generation, incarnation));
    const previewValue = await verifiedStoredPreview(await readPreview(receipt.previewDigest), receipt.previewDigest, session.generation, incarnation);
    const previewMetadata = previewValue ? parseDesignCandidateArtifactV1(previewValue.metadata) : null;
    const previewAnchor = previewValue && previewProofs.find((proof) => proof.digest === previewValue.digest);
    return Boolean(decisionValue && decisionValue.candidateDigest === receipt.candidateDigest && decisionValue.accepted === (receipt.outcome === 'selected') && previewValue && previewAnchor?.proofDigest === previewValue.artifactDigest && previewValue.generation === session.generation && previewValue.sessionIncarnation === incarnation && previewValue.digest === receipt.previewDigest && previewMetadata && previewMetadata.candidateDigest === receipt.candidateDigest && sameSource(previewMetadata.source, session.source));
  }
  // Every remaining generic-store kind is a closed field projection with no
  // image-capable value slot, live identity, or execution authority.
  return Boolean(parseBrandPolicyV1(value) || parseCreativeDirectionV1(value) || parseStudioTaskGraphV1(value));
}

export class CreativeStudioDatabase {
  private readonly envelope: AutomationIdbEnvelope;
  private readonly options: CreativeStudioDatabaseOptions;
  private readonly ephemeralSessions = new Map<StudioDigest, SessionRow>();
  private readonly ephemeralArtifacts = new Map<string, ArtifactRow>();
  private readonly ephemeralReferences = new Map<string, ReferenceRow>();
  private readonly ephemeralPreviews = new Map<string, PreviewRow>();
  private readonly sessionCapabilities = new WeakMap<StudioSessionWriteCapabilityV1, SessionCapabilityBinding>();
  private forceEphemeral = false;
  private lastFailure: 'quota-exceeded' | 'unavailable' = 'unavailable';
  constructor(options: CreativeStudioDatabaseOptions = {}) {
    this.options = options;
    this.forceEphemeral = !options.idbEnvelope && !options.openDatabase && !(options.indexedDb ?? globalThis.indexedDB);
    this.envelope = options.idbEnvelope ?? createAutomationIdbEnvelope({ databaseName: options.databaseName ?? CREATIVE_STUDIO_DB_NAME, version: CREATIVE_STUDIO_DB_VERSION, indexedDb: options.indexedDb, openDatabase: options.openDatabase, openTimeoutMs: options.openTimeoutMs, upgrade: (db) => {
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_SESSIONS_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_SESSIONS_STORE, { keyPath: 'sessionKey' }); store.createIndex('byUpdatedAt', 'updatedAt'); }
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_ARTIFACTS_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_ARTIFACTS_STORE, { keyPath: 'key' }); store.createIndex('bySessionKey', 'sessionKey'); }
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_REFERENCES_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_REFERENCES_STORE, { keyPath: 'key' }); store.createIndex('bySessionKey', 'sessionKey'); }
      if (!db.objectStoreNames.contains(CREATIVE_STUDIO_PREVIEWS_STORE)) { const store = db.createObjectStore(CREATIVE_STUDIO_PREVIEWS_STORE, { keyPath: 'key' }); store.createIndex('bySessionKey', 'sessionKey'); }
    }, messages: { unavailable: 'IndexedDB is unavailable; Creative Studio is using ephemeral local memory.', openFailed: 'Failed to open Creative Studio storage.', blocked: 'Creative Studio storage upgrade is blocked.', timeout: 'Timed out opening Creative Studio storage.', transactionAborted: 'Creative Studio storage transaction aborted.', transactionFailed: 'Creative Studio storage transaction failed.' } });
  }
  private get now(): number { return (this.options.now ?? Date.now)(); }
  private createIncarnation(): StudioSessionIncarnation | null {
    if (!globalThis.crypto?.getRandomValues) return null;
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
      const incarnation = [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
      if (!mintedSessionIncarnations.has(incarnation)) { mintedSessionIncarnations.add(incarnation); return incarnation; }
    }
    return null;
  }
  private capabilityBinding(value: StudioSessionWriteCapabilityV1): SessionCapabilityBinding | null { return this.sessionCapabilities.get(value) ?? null; }
  private key(sessionKey: StudioDigest, digest: StudioDigest): string { return `${sessionKey}:${digest}`; }
  private request<T>(value: IDBRequest<T>): Promise<T> { return (this.options.idbRequestResult ?? idbRequestResult)(value, 'Creative Studio storage request failed.'); }
  private async snapshotInTransaction(tx: IDBTransaction, sessionKey: StudioDigest): Promise<SessionStorageSnapshot | null> {
    const [parent, artifactValues, referenceValues, previewValues] = await Promise.all([
      this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey)),
      this.request(tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE).index('bySessionKey').getAll(sessionKey, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession + 1)),
      this.request(tx.objectStore(CREATIVE_STUDIO_REFERENCES_STORE).index('bySessionKey').getAll(sessionKey, CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession + 1)),
      this.request(tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE).index('bySessionKey').getAll(sessionKey, CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession + 1)),
    ]);
    const artifacts = readDenseDataArray(artifactValues, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession + 1);
    const references = readDenseDataArray(referenceValues, CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession + 1);
    const previews = readDenseDataArray(previewValues, CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession + 1);
    if (!artifacts || !references || !previews || artifacts.length > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || previews.length > CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return null;
    return Object.freeze({ parent, artifacts: Object.freeze([...artifacts]), references: Object.freeze([...references]), previews: Object.freeze([...previews]) });
  }
  private async persistentSnapshot(sessionKey: StudioDigest): Promise<SessionStorageSnapshot | null> {
    if (this.forceEphemeral) return null;
    try { return await this.envelope.transact([CREATIVE_STUDIO_SESSIONS_STORE, CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE], 'readonly', async (tx) => this.snapshotInTransaction(tx, sessionKey)); } catch { return null; }
  }
  private ephemeralSnapshot(sessionKey: StudioDigest): SessionStorageSnapshot {
    return Object.freeze({ parent: this.ephemeralSessions.get(sessionKey), artifacts: Object.freeze([...this.ephemeralArtifacts.values()].filter((value) => value.sessionKey === sessionKey)), references: Object.freeze([...this.ephemeralReferences.values()].filter((value) => value.sessionKey === sessionKey)), previews: Object.freeze([...this.ephemeralPreviews.values()].filter((value) => value.sessionKey === sessionKey)) });
  }
  private async persistent<T>(work: (tx: IDBTransaction) => Promise<T>): Promise<T | null> {
    if (this.forceEphemeral) return null;
    try { return await this.envelope.transact([CREATIVE_STUDIO_SESSIONS_STORE, CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE], 'readwrite', work); } catch (error) { this.lastFailure = error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota-exceeded' : 'unavailable'; return null; }
  }
  async acquireSessionWriteCapability(sessionKey: StudioDigest): Promise<StudioSessionWriteCapabilityV1 | null> {
    if (!validKey(sessionKey)) return null;
    let parent: SessionRow | null;
    if (this.forceEphemeral) parent = this.ephemeralSessions.get(sessionKey) ?? null;
    else {
      try { parent = await this.envelope.transact(CREATIVE_STUDIO_SESSIONS_STORE, 'readonly', async (tx) => row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey)))); }
      catch { return null; }
    }
    if (!parent) return null;
    const capability = Object.freeze({ sessionKey });
    this.sessionCapabilities.set(capability, Object.freeze({ sessionKey, incarnation: parent.incarnation }));
    return capability;
  }
  async createSession(sessionKey: StudioDigest, session: unknown): Promise<StudioSaveResult> {
    const parsed = parseCreativeStudioSessionV1(session); if (!validKey(sessionKey) || !parsed || parsed.phase !== 'briefing' || parsed.selectedCandidateDigest !== null || parsed.publishedReceiptDigest !== null || parsed.candidateDigests.length !== 0) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const incarnation = this.createIncarnation(); if (!incarnation) return { status: 'failed', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const time = this.now; const candidate: SessionRow = Object.freeze({ kind: 'creative-studio-session-row-v2', sessionKey, incarnation, version: 1, session: parsed, referenceProofs: Object.freeze([]), previewProofs: Object.freeze([]), createdAt: time, updatedAt: time });
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const existingValue = await this.request(store.get(sessionKey)); if (existingValue !== undefined) { const existing = row(existingValue); return existing?.session && canonicalCreativeStudioArtifactV1(existing.session) === canonicalCreativeStudioArtifactV1(parsed) ? Object.freeze({ status: 'existing' as const }) : Object.freeze({ status: 'conflict' as const }); } const count = await this.request(store.count()); if (!Number.isSafeInteger(count) || count < 0 || count > CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) return Object.freeze({ status: 'invalid' as const }); if (count === CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) { const raw = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxSessions + 1); if (!raw || raw.length !== count) return Object.freeze({ status: 'invalid' as const }); const rows = raw.map(row).filter((item): item is SessionRow => item !== null).filter((item) => terminal(item.session)).sort((a, b) => a.updatedAt - b.updatedAt); const evicted = rows[0]; if (!evicted) return Object.freeze({ status: 'invalid' as const }); await this.request(store.delete(evicted.sessionKey)); await this.deleteRelatedInTransaction(tx, evicted.sessionKey); } await this.request(store.add(candidate)); return Object.freeze({ status: 'created' as const }); });
    if (persistent) return { ...persistent, persistence: 'persistent' };
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const existing = this.ephemeralSessions.get(sessionKey); if (existing) return canonicalCreativeStudioArtifactV1(existing.session) === canonicalCreativeStudioArtifactV1(parsed) ? { status: 'existing', persistence: 'ephemeral' } : { status: 'conflict', persistence: 'ephemeral' };
    if (!this.trimEphemeralSessions()) return { status: 'invalid', persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveSession(capability: StudioSessionWriteCapabilityV1, expectedVersion: number, session: unknown): Promise<StudioSaveResult> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    const parsed = parseCreativeStudioSessionV1(session); if (!validKey(sessionKey) || !Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const validateSelection = async (snapshot: SessionStorageSnapshot): Promise<boolean> => {
      const parent = row(snapshot.parent); if (!parent || parent.session.generation !== parsed.generation) return false;
      const readArtifact: ReadRelatedRow = async (digest) => snapshot.artifacts.find((value) => storedArtifactRow(value)?.digest === digest);
      const readReference: ReadRelatedRow = async (digest) => snapshot.references.find((value) => storedReferenceRow(value)?.digest === digest);
      return selectedDependenciesPersisted(parsed, parent.incarnation, parent.referenceProofs, parent.previewProofs, readArtifact, readReference, snapshot.artifacts, snapshot.previews);
    };
    const save = (current: SessionRow | undefined): SessionRow | 'conflict' | 'invalid' => {
      if (!current || current.incarnation !== expectedIncarnation) return 'invalid';
      if (current.version !== expectedVersion) return 'conflict';
      if (current.session.source.sourceDigest !== parsed.source.sourceDigest || current.session.source.sourceRevision !== parsed.source.sourceRevision || current.session.briefDigest !== parsed.briefDigest || current.session.generation !== parsed.generation) return 'invalid';
      if (!transitionCreativeStudioSessionV1(current.session, parsed.phase, { candidateDigests: parsed.candidateDigests, selectedCandidateDigest: parsed.selectedCandidateDigest, publishedReceiptDigest: parsed.publishedReceiptDigest })) return 'invalid';
      return Object.freeze({ ...current, version: current.version + 1, session: parsed, updatedAt: this.now });
    };
    const preflight = parsed.phase === 'selected' && !this.forceEphemeral ? await this.persistentSnapshot(sessionKey) : null;
    if (parsed.phase === 'selected' && !this.forceEphemeral && !preflight) return { status: this.lastFailure, persistence: 'persistent' };
    if (parsed.phase === 'selected' && preflight && !await validateSelection(preflight)) return { status: 'invalid', persistence: 'persistent' };
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const currentValue = preflight ? (await this.snapshotInTransaction(tx, sessionKey)) : await this.request(store.get(sessionKey)); if (preflight && (!currentValue || !sameSnapshot(preflight, currentValue as SessionStorageSnapshot))) return Object.freeze({ status: 'invalid' as const }); const current = row(preflight ? (currentValue as SessionStorageSnapshot).parent : currentValue); const next = save(current ?? undefined); if (next === 'conflict' || next === 'invalid') return Object.freeze({ status: next }); await this.request(store.put(next)); return Object.freeze({ status: 'created' as const }); });
    if (persistent) return { ...persistent, persistence: 'persistent' };
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const ephemeralPreflight = this.ephemeralSnapshot(sessionKey); if (parsed.phase === 'selected' && !await validateSelection(ephemeralPreflight)) return { status: 'invalid', persistence: 'ephemeral' }; if (!sameSnapshot(ephemeralPreflight, this.ephemeralSnapshot(sessionKey))) return { status: 'conflict', persistence: 'ephemeral' }; const next = save(this.ephemeralSessions.get(sessionKey)); if (next === 'conflict' || next === 'invalid') return { status: next, persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, next); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveArtifact(capability: StudioSessionWriteCapabilityV1, expectedGeneration: number, value: unknown): Promise<StudioSaveResult> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    const parsed = artifact(value); if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validIncarnation(expectedIncarnation) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed); const canonical = canonicalCreativeStudioArtifactV1(parsed); if (new TextEncoder().encode(canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytes) return { status: 'quota-exceeded', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const validate = async (snapshot: SessionStorageSnapshot): Promise<boolean> => { const parent = row(snapshot.parent); if (!parent || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return false; return artifactMatchesSession(parent.session, parent.incarnation, parent.referenceProofs, parent.previewProofs, parsed, digest, async (relatedDigest) => snapshot.artifacts.find((entry) => storedArtifactRow(entry)?.digest === relatedDigest), async (relatedDigest) => snapshot.references.find((entry) => storedReferenceRow(entry)?.digest === relatedDigest), async (relatedDigest) => snapshot.previews.find((entry) => storedPreviewRow(entry)?.digest === relatedDigest)); };
    const preflight = !this.forceEphemeral ? await this.persistentSnapshot(sessionKey) : null;
    if (!this.forceEphemeral && !preflight) return { status: this.lastFailure, persistence: 'persistent' };
    if (preflight && !await validate(preflight)) return { status: 'invalid', persistence: 'persistent' };
    const persistent = await this.persistent(async (tx) => { const currentSnapshot = await this.snapshotInTransaction(tx, sessionKey); if (!currentSnapshot || !preflight || !sameSnapshot(preflight, currentSnapshot)) return 'invalid' as const; const stored = row(currentSnapshot.parent); if (!stored || stored.session.generation !== expectedGeneration || stored.incarnation !== expectedIncarnation) return 'invalid' as const; const store = tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE); const candidate: ArtifactRow = Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest, canonical, createdAt: this.now }); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedArtifactRow(existing); return prior?.generation === expectedGeneration && prior.sessionIncarnation === expectedIncarnation && prior.canonical === candidate.canonical ? 'existing' as const : 'conflict' as const; } const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1); if (!all) return 'invalid' as const; const storedRows = all.map(storedArtifactRow); if (storedRows.some((item) => item === null)) return 'invalid' as const; const totalBytes = storedRows.reduce((sum, item) => sum + new TextEncoder().encode(item!.canonical).byteLength, 0); if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || currentSnapshot.artifacts.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + new TextEncoder().encode(candidate.canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const ephemeralPreflight = this.ephemeralSnapshot(sessionKey); if (!await validate(ephemeralPreflight) || !sameSnapshot(ephemeralPreflight, this.ephemeralSnapshot(sessionKey))) return { status: 'invalid', persistence: 'ephemeral' }; const candidate: ArtifactRow = Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest, canonical, createdAt: this.now }); const key = this.key(sessionKey, digest), existing = this.ephemeralArtifacts.get(key); if (existing) return { status: existing.generation === expectedGeneration && existing.sessionIncarnation === expectedIncarnation && existing.canonical === candidate.canonical ? 'existing' : 'conflict', persistence: 'ephemeral' }; const candidateBytes = new TextEncoder().encode(candidate.canonical).byteLength; const totalBytes = [...this.ephemeralArtifacts.values()].reduce((sum, item) => sum + new TextEncoder().encode(item.canonical).byteLength, 0); if (this.ephemeralArtifacts.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || ephemeralPreflight.artifacts.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + candidateBytes > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralArtifacts.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async loadArtifact(sessionKey: StudioDigest, expectedGeneration: number, digest: StudioDigest): Promise<StudioArtifactReadResult> {
    const persistence: CreativeStudioPersistence = this.forceEphemeral ? 'ephemeral' : 'persistent';
    if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validKey(digest)) return { status: 'missing', artifact: null, persistence };
    const decode = async (value: unknown, expectedIncarnation: StudioSessionIncarnation): Promise<StudioArtifactReadResult> => {
      if (value === undefined) return { status: 'missing', artifact: null, persistence };
      const stored = storedArtifactRow(value);
      if (!stored || stored.sessionKey !== sessionKey || stored.sessionIncarnation !== expectedIncarnation || stored.generation !== expectedGeneration || stored.digest !== digest) return { status: 'corrupt', artifact: null, persistence };
      const parsed = await verifiedStoredArtifact(value, digest, expectedGeneration, expectedIncarnation);
      return parsed ? { status: 'loaded', artifact: parsed, persistence } : { status: 'corrupt', artifact: null, persistence };
    };
    if (this.forceEphemeral) { const parent = this.ephemeralSessions.get(sessionKey); return parent?.session.generation === expectedGeneration ? decode(this.ephemeralArtifacts.get(this.key(sessionKey, digest)), parent.incarnation) : { status: 'missing', artifact: null, persistence }; }
    try {
      const result = await this.envelope.transact([CREATIVE_STUDIO_SESSIONS_STORE, CREATIVE_STUDIO_ARTIFACTS_STORE], 'readonly', async (tx) => { const parent = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey))); return parent?.session.generation === expectedGeneration ? { value: await this.request(tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE).get([sessionKey, digest])), incarnation: parent.incarnation } : null; });
      return result === null || result.value === undefined ? { status: 'missing', artifact: null, persistence } : decode(result.value, result.incarnation);
    } catch { return { status: 'unavailable', artifact: null, persistence: 'persistent' }; }
  }
  async saveReferenceMetadata(capability: StudioSessionWriteCapabilityV1, expectedGeneration: number, board: unknown): Promise<StudioSaveResult> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    const parsed = parseReferenceBoardV1(board);
    if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validIncarnation(expectedIncarnation) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed);
    const references = Object.freeze(parsed.references.map((reference) => Object.freeze({ digest: reference.digest, role: reference.role, width: reference.width, height: reference.height })));
    const proof = parseReferenceBoardV1({ version: parsed.version, kind: parsed.kind, references: parsed.references.map((reference) => ({ ...reference, summary: REDACTED_REFERENCE_SUMMARY })) });
    if (!proof) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const proofCanonical = canonicalCreativeStudioArtifactV1(proof); const proofDigest = await digestCreativeStudioArtifactV1(proof);
    const makeCandidate = (): ReferenceRow => Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest, proofDigest, proofCanonical, references, createdAt: this.now });
    const persistent = await this.persistent(async (tx) => {
      const sessions = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const parent = row(await this.request(sessions.get(sessionKey)));
      if (!parent || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return 'invalid' as const;
      const anchor = parent.referenceProofs.find((value) => value.digest === digest);
      if (anchor && anchor.proofDigest !== proofDigest) return 'invalid' as const;
      const candidate = makeCandidate(); const store = tx.objectStore(CREATIVE_STUDIO_REFERENCES_STORE); const existing = await this.request(store.get(candidate.key));
      if (existing !== undefined) { const prior = storedReferenceRow(existing); return prior?.generation === expectedGeneration && prior.sessionIncarnation === expectedIncarnation && anchor?.proofDigest === prior.proofDigest && prior.proofDigest === proofDigest && JSON.stringify(prior.references) === JSON.stringify(candidate.references) ? 'existing' as const : 'conflict' as const; }
      const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxReferences + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxReferences + 1); if (!all) return 'invalid' as const; const rows = all.map(storedReferenceRow); if (rows.some((value) => value === null)) return 'invalid' as const;
      const globalReferences = rows.reduce((sum, value) => sum + value!.references.length, 0); const sessionReferences = rows.filter((value) => value!.sessionKey === sessionKey).reduce((sum, value) => sum + value!.references.length, 0);
      if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || globalReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || sessionReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || (!anchor && parent.referenceProofs.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession)) return 'quota-exceeded' as const;
      await this.request(store.add(candidate)); if (!anchor) await this.request(sessions.put(Object.freeze({ ...parent, referenceProofs: Object.freeze([...parent.referenceProofs, Object.freeze({ digest, proofDigest })]) })));
      return 'created' as const;
    });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const parent = this.ephemeralSessions.get(sessionKey); if (!parent || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return { status: 'invalid', persistence: 'ephemeral' };
    const anchor = parent.referenceProofs.find((value) => value.digest === digest); if (anchor && anchor.proofDigest !== proofDigest) return { status: 'invalid', persistence: 'ephemeral' };
    const candidate = makeCandidate(); const key = this.key(sessionKey, digest), existing = this.ephemeralReferences.get(key);
    if (existing) return { status: existing.generation === expectedGeneration && existing.sessionIncarnation === expectedIncarnation && anchor?.proofDigest === existing.proofDigest && existing.proofDigest === proofDigest && JSON.stringify(existing.references) === JSON.stringify(candidate.references) ? 'existing' : 'conflict', persistence: 'ephemeral' };
    const globalReferences = [...this.ephemeralReferences.values()].reduce((sum, value) => sum + value.references.length, 0); const sessionReferences = [...this.ephemeralReferences.values()].filter((value) => value.sessionKey === sessionKey).reduce((sum, value) => sum + value.references.length, 0);
    if (this.ephemeralReferences.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || [...this.ephemeralReferences.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || globalReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || sessionReferences + references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || (!anchor && parent.referenceProofs.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession)) return { status: 'quota-exceeded', persistence: 'ephemeral' };
    this.ephemeralReferences.set(key, candidate); if (!anchor) this.ephemeralSessions.set(sessionKey, Object.freeze({ ...parent, referenceProofs: Object.freeze([...parent.referenceProofs, Object.freeze({ digest, proofDigest })]) })); return { status: 'created', persistence: 'ephemeral' };
  }
  async savePreviewMetadata(capability: StudioSessionWriteCapabilityV1, expectedGeneration: number, value: unknown): Promise<StudioSaveResult> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    const parsed = parseDesignCandidateArtifactV1(value); if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validIncarnation(expectedIncarnation) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const artifactCanonical = canonicalCreativeStudioArtifactV1(parsed); const artifactDigest = await digestCreativeStudioArtifactV1(parsed);
    const validate = async (snapshot: SessionStorageSnapshot): Promise<boolean> => { const parent = row(snapshot.parent); if (!parent || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation || !sameSource(parsed.source, parent.session.source)) return false; return candidateStoredForSession(parent.session, parent.incarnation, parent.referenceProofs, parsed.candidateDigest, async (digest) => snapshot.artifacts.find((entry) => storedArtifactRow(entry)?.digest === digest), async (digest) => snapshot.references.find((entry) => storedReferenceRow(entry)?.digest === digest)); };
    const preflight = !this.forceEphemeral ? await this.persistentSnapshot(sessionKey) : null;
    if (!this.forceEphemeral && !preflight) return { status: this.lastFailure, persistence: 'persistent' };
    if (preflight && !await validate(preflight)) return { status: 'invalid', persistence: 'persistent' };
    const persistent = await this.persistent(async (tx) => { const currentSnapshot = await this.snapshotInTransaction(tx, sessionKey); if (!currentSnapshot || !preflight || !sameSnapshot(preflight, currentSnapshot)) return 'invalid' as const; const parent = row(currentSnapshot.parent); if (!parent || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return 'invalid' as const; const anchor = parent.previewProofs.find((proof) => proof.digest === parsed.previewDigest); if (anchor && anchor.proofDigest !== artifactDigest) return 'invalid' as const; const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest: parsed.previewDigest, artifactDigest, artifactCanonical, metadata: parsed, createdAt: this.now }); const store = tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedPreviewRow(existing); return prior?.generation === expectedGeneration && prior.sessionIncarnation === expectedIncarnation && anchor?.proofDigest === prior.artifactDigest && prior.artifactDigest === artifactDigest && prior.artifactCanonical === artifactCanonical ? 'existing' as const : 'conflict' as const; } if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || currentSnapshot.previews.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession || (!anchor && parent.previewProofs.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession)) return 'quota-exceeded' as const; await this.request(store.add(candidate)); if (!anchor) await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).put(Object.freeze({ ...parent, previewProofs: Object.freeze([...parent.previewProofs, Object.freeze({ digest: parsed.previewDigest, proofDigest: artifactDigest })]) }))); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const ephemeralPreflight = this.ephemeralSnapshot(sessionKey); if (!await validate(ephemeralPreflight) || !sameSnapshot(ephemeralPreflight, this.ephemeralSnapshot(sessionKey))) return { status: 'invalid', persistence: 'ephemeral' }; const parent = row(ephemeralPreflight.parent)!; const anchor = parent.previewProofs.find((proof) => proof.digest === parsed.previewDigest); if (anchor && anchor.proofDigest !== artifactDigest) return { status: 'invalid', persistence: 'ephemeral' }; const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest: parsed.previewDigest, artifactDigest, artifactCanonical, metadata: parsed, createdAt: this.now }); const key = this.key(sessionKey, parsed.previewDigest), existing = this.ephemeralPreviews.get(key); if (existing) return { status: existing.generation === expectedGeneration && existing.sessionIncarnation === expectedIncarnation && anchor?.proofDigest === existing.artifactDigest && existing.artifactDigest === artifactDigest && existing.artifactCanonical === artifactCanonical ? 'existing' : 'conflict', persistence: 'ephemeral' }; if (this.ephemeralPreviews.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || ephemeralPreflight.previews.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession || (!anchor && parent.previewProofs.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession)) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralPreviews.set(key, candidate); if (!anchor) this.ephemeralSessions.set(sessionKey, Object.freeze({ ...parent, previewProofs: Object.freeze([...parent.previewProofs, Object.freeze({ digest: parsed.previewDigest, proofDigest: artifactDigest })]) })); return { status: 'created', persistence: 'ephemeral' };
  }
  async listSessions(): Promise<StudioListSessionsResultV1> {
    if (this.forceEphemeral) return this.listEphemeral();
    try { const snapshot = await this.envelope.transact(CREATIVE_STUDIO_SESSIONS_STORE, 'readonly', async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); return { total: await this.request(store.count()), rows: await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions)) }; }); const values = readDenseDataArray(snapshot.rows, CREATIVE_STUDIO_STORAGE_POLICY.maxSessions); if (!values || !Number.isSafeInteger(snapshot.total) || snapshot.total < values.length) throw new Error('Invalid Creative Studio session listing.'); const sessions: StudioSessionSnapshotV1[] = []; let corruptCount = 0; for (const value of values) { const parsed = row(value); if (parsed) sessions.push(Object.freeze({ sessionKey: parsed.sessionKey, version: parsed.version, session: parsed.session, createdAt: parsed.createdAt, updatedAt: parsed.updatedAt })); else corruptCount += 1; } sessions.sort((a, b) => b.updatedAt - a.updatedAt); return Object.freeze({ status: 'listed', sessions: Object.freeze(sessions), corruptCount, overflowCount: Math.max(0, snapshot.total - values.length), persistence: 'persistent' }); } catch { return Object.freeze({ status: 'unavailable', sessions: Object.freeze([]), corruptCount: 0, overflowCount: 0, persistence: 'persistent' }); }
  }
  async deleteSession(capability: StudioSessionWriteCapabilityV1): Promise<Readonly<{ status: 'deleted' | 'missing' | 'invalid' | 'unavailable'; persistence: CreativeStudioPersistence }>> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    if (!validKey(sessionKey) || !validIncarnation(expectedIncarnation)) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const persistent = await this.persistent(async (tx) => {
      const sessions = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE);
      const parent = row(await this.request(sessions.get(sessionKey)));
      if (parent && parent.incarnation !== expectedIncarnation) return 'invalid' as const;
      const exists = parent !== null;
      await Promise.all([this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_ARTIFACTS_STORE, sessionKey), this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_REFERENCES_STORE, sessionKey), this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_PREVIEWS_STORE, sessionKey)]);
      if (!exists) return 'missing' as const;
      await this.request(sessions.delete(sessionKey));
      return 'deleted' as const;
    });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: 'unavailable', persistence: 'persistent' }; const parent = this.ephemeralSessions.get(sessionKey); if (parent && parent.incarnation !== expectedIncarnation) return { status: 'invalid', persistence: 'ephemeral' }; const existed = this.ephemeralSessions.delete(sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === sessionKey) map.delete(key); return { status: existed ? 'deleted' : 'missing', persistence: 'ephemeral' };
  }
  private deleteRelatedByCursor(tx: IDBTransaction, name: string, sessionKey: StudioDigest): Promise<void> {
    const store = tx.objectStore(name);
    const request = store.index('bySessionKey').openKeyCursor(sessionKey);
    return new Promise((resolve, reject) => {
      let settled = false;
      const fail = (error: unknown): void => {
        if (settled) return;
        settled = true;
        reject(error instanceof Error || error instanceof DOMException ? error : new Error('Creative Studio cursor cleanup failed.'));
      };
      request.onerror = () => fail(request.error);
      request.onsuccess = () => {
        if (settled) return;
        const cursor = request.result;
        if (!cursor) { settled = true; resolve(); return; }
        let deletion: IDBRequest<undefined>;
        try { deletion = store.delete(cursor.primaryKey); } catch (error) { fail(error); return; }
        deletion.onerror = () => fail(deletion.error);
        deletion.onsuccess = () => {
          try { cursor.continue(); } catch (error) { fail(error); }
        };
      };
    });
  }
  private async deleteRelatedInTransaction(tx: IDBTransaction, sessionKey: StudioDigest): Promise<void> { for (const name of [CREATIVE_STUDIO_ARTIFACTS_STORE, CREATIVE_STUDIO_REFERENCES_STORE, CREATIVE_STUDIO_PREVIEWS_STORE]) await this.deleteRelatedByCursor(tx, name, sessionKey); }
  private trimEphemeralSessions(): boolean { if (this.ephemeralSessions.size < CREATIVE_STUDIO_STORAGE_POLICY.maxSessions) return true; const oldest = [...this.ephemeralSessions.values()].filter((item) => terminal(item.session)).sort((a, b) => a.updatedAt - b.updatedAt)[0]; if (!oldest) return false; this.ephemeralSessions.delete(oldest.sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === oldest.sessionKey) map.delete(key); return true; }
  private listEphemeral(): StudioListSessionsResultV1 { const sessions = [...this.ephemeralSessions.values()].sort((a, b) => b.updatedAt - a.updatedAt).map((value) => Object.freeze({ sessionKey: value.sessionKey, version: value.version, session: value.session, createdAt: value.createdAt, updatedAt: value.updatedAt })); return Object.freeze({ status: 'listed', sessions: Object.freeze(sessions), corruptCount: 0, overflowCount: 0, persistence: 'ephemeral' }); }
}
