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
  type DesignCandidateArtifactV1,
  type ReferenceBoardV1,
  type StudioDigest,
} from '@/lib/automation/studio/contracts';
import { verifyStudioEvidencePackV1, type StudioEvidencePackV1 } from '@/lib/automation/studio/evidence';
import { createAutomationIdbEnvelope, idbRequestResult, type AutomationIdbEnvelope } from '@/lib/automation/core/idb';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';
import {
  createStudioStorageIntegrity,
  type StudioStorageIntegrity,
  type StudioStorageIntegrityKind,
} from './studioStorageIntegrity';
import { canonicalBrandKitV1, digestBrandKitV1, parseBrandKitV1, type BrandKitV1 } from '@/lib/automation/studio/brand/brandKit';
import {
  canonicalReferenceFactsV1,
  digestReferenceFactsV1,
  parseReferenceFactsV1,
  type ReferenceFactsV1,
} from '@/lib/automation/studio/references/referenceFacts';
import { TASTE_MEMORY_RETENTION_MS, canonicalTasteEventV1, verifyTasteEventV1, type TasteEventV1 } from '@/lib/automation/studio/memory/tasteMemory';

export const CREATIVE_STUDIO_DB_NAME = 'gimpshop-creative-studio';
/**
 * Pre-release, non-destructive schema cutover. Studio was never shipped, but
 * V1 development rows use an incompatible session/candidate grammar. V2 uses
 * fresh stores and leaves every V1 store untouched for explicit rollback or
 * manual cleanup; Phase 1 code can neither read nor silently accept V1 rows.
 * Earlier pre-release V2 rows are also deliberately quarantined by the exact
 * row parsers below when their reference/evidence grammar differs. Moving an
 * already-open development profile between builds requires clearing this
 * Studio database; an older binary cannot open a database already at V3.
 *
 * V3 is purely additive: it opens DT4's three durable, session-independent
 * asset stores (ADR 0042) and touches no V2 store, row, or code path. The
 * bump exists because the two families share one database — a second module
 * opening this database at its own version would fight this one over the
 * upgrade, which is a correctness hazard rather than a style preference.
 */
export const CREATIVE_STUDIO_DB_VERSION = 3;
export const CREATIVE_STUDIO_SESSIONS_STORE = 'sessions-v2';
export const CREATIVE_STUDIO_ARTIFACTS_STORE = 'artifacts-v2';
export const CREATIVE_STUDIO_REFERENCES_STORE = 'references-v2';
export const CREATIVE_STUDIO_PREVIEWS_STORE = 'previews-v2';
/**
 * Durable local assets. Unlike every store above them these are NOT scoped to a
 * session, a generation, or an incarnation: a brand outlives the brief it was
 * first used on, which is the entire point of ADR 0042. They are digest-keyed
 * and integrity-tagged, and only a human gesture writes them.
 */
export const CREATIVE_STUDIO_BRAND_KITS_STORE = 'brand-kits-v3';
export const CREATIVE_STUDIO_REFERENCE_ASSETS_STORE = 'reference-assets-v3';
export const CREATIVE_STUDIO_TASTE_STORE = 'taste-events-v3';
export const CREATIVE_STUDIO_DURABLE_POLICY = Object.freeze({ maxBrandKits: 8, maxReferenceAssets: 64, maxTasteEvents: 128 });
export const CREATIVE_STUDIO_STORAGE_POLICY = Object.freeze({ maxSessions: 20, maxArtifactsPerSession: 64, maxArtifacts: 512, maxArtifactCanonicalBytes: 64 * 1_024, maxArtifactCanonicalBytesTotal: 4 * 1_024 * 1_024, maxPreviewsPerSession: 8, maxPreviews: 64, maxReferencesPerSession: 24, maxReferences: 480 });
export const CREATIVE_STUDIO_STORAGE_KIND_ADMISSION_V1 = Object.freeze({
  'creative-studio-brief': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'objective', 'audience', 'deliverable', 'hierarchy', 'requiredCopy', 'constraints', 'acceptanceCriteria']) }),
  'brand-policy': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'summary', 'allowedColors', 'allowedFontFamilies', 'rules']) }),
  'reference-board': Object.freeze({ store: 'references', fields: Object.freeze(['digest', 'role', 'summary', 'width', 'height']) }),
  'creative-direction': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'direction', 'rationale', 'hierarchy', 'referenceDigests']) }),
  'design-candidate-spec': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'briefDigest', 'brandPolicyDigest', 'referenceBoardDigest', 'source', 'directionDigest', 'canvasWidth', 'canvasHeight', 'layout', 'elements']) }),
  'design-candidate-artifact': Object.freeze({ store: 'previews', fields: Object.freeze(['version', 'kind', 'candidateDigest', 'materializationDigest', 'source', 'previewDigest', 'previewWidth', 'previewHeight', 'previewByteLength']) }),
  'design-critique': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'role', 'candidateDigest', 'disposition', 'rationale', 'evidence']) }),
  'studio-task-graph': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'tasks']) }),
  'studio-decision': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'candidateDigest', 'materializationDigest', 'previewDigest', 'evidenceDigest', 'rationale', 'accepted']) }),
  'studio-receipt': Object.freeze({ store: 'artifacts', fields: Object.freeze(['version', 'kind', 'briefDigest', 'source', 'generation', 'candidateDigest', 'materializationDigest', 'previewDigest', 'evidenceDigest', 'decisionDigest', 'materializerVersion', 'mappingVersion', 'publicationKind', 'revision', 'outcome']) }),
  'creative-studio-session': Object.freeze({ store: 'sessions', fields: Object.freeze(['version', 'kind', 'phase', 'briefDigest', 'source', 'generation', 'candidateDigests', 'selectedCandidateDigest', 'publishedReceiptDigest']) }),
} as const);
const DIGEST = /^[a-f0-9]{64}$/u;
const INCARNATION = /^[a-f0-9]{32}$/u;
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
  /**
   * The tag source for durable assets (ADR 0042). Injectable for tests; the
   * default binds to this database's name, so a tag written by one profile
   * cannot verify in another.
   */
  readonly integrity?: StudioStorageIntegrity;
}
export type CreativeStudioPersistence = 'persistent' | 'ephemeral';
type StudioSessionIncarnation = string;
export interface StudioSessionWriteCapabilityV1 { readonly sessionKey: StudioDigest; }
export type StudioSaveResult = Readonly<{ status: 'created' | 'existing' | 'conflict' | 'invalid' | 'quota-exceeded' | 'unavailable' | 'failed'; persistence: CreativeStudioPersistence }>;
export type StudioArtifactReadResult = Readonly<{ status: 'loaded' | 'missing' | 'corrupt' | 'unavailable'; artifact: unknown | null; persistence: CreativeStudioPersistence }>;
export interface StudioSessionSnapshotV1 { readonly sessionKey: StudioDigest; readonly version: number; readonly session: CreativeStudioSessionV1; readonly createdAt: number; readonly updatedAt: number; }
export interface StudioListSessionsResultV1 { readonly status: 'listed' | 'unavailable'; readonly sessions: readonly StudioSessionSnapshotV1[]; readonly corruptCount: number; readonly overflowCount: number; readonly persistence: CreativeStudioPersistence; }
interface SessionRow extends StudioSessionSnapshotV1 { readonly kind: 'creative-studio-session-row-v2'; readonly incarnation: StudioSessionIncarnation; }
interface ArtifactRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly sessionIncarnation: StudioSessionIncarnation; readonly generation: number; readonly digest: StudioDigest; readonly canonical: string; readonly createdAt: number; }
/** Local metadata only. ADR 0035 does not authorize durable reference pixels. */
interface ReferenceRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly sessionIncarnation: StudioSessionIncarnation; readonly generation: number; readonly digest: StudioDigest; readonly canonical: string; readonly board: ReferenceBoardV1; readonly createdAt: number; }
interface PreviewRow { readonly key: [StudioDigest, StudioDigest]; readonly sessionKey: StudioDigest; readonly sessionIncarnation: StudioSessionIncarnation; readonly generation: number; readonly digest: StudioDigest; readonly artifactDigest: StudioDigest; readonly artifactCanonical: string; readonly metadata: DesignCandidateArtifactV1; readonly evidence: StudioEvidencePackV1; readonly createdAt: number; }
interface SessionStorageSnapshot { readonly parent: unknown; readonly artifacts: readonly unknown[]; readonly references: readonly unknown[]; readonly previews: readonly unknown[]; }
interface SessionCapabilityBinding { readonly sessionKey: StudioDigest; readonly incarnation: StudioSessionIncarnation; readonly version: number; readonly sessionCanonical: string; }

/**
 * A durable asset row. `tag` covers the other three fields, so a row cannot be
 * back-dated, re-pointed at another digest, or edited in place without the tag
 * failing — and a row with no tag is never written in the first place.
 */
interface DurableAssetRow { readonly digest: StudioDigest; readonly canonical: string; readonly createdAt: number; readonly tag: string; }
interface DurableAssetDescriptor<T> {
  readonly store: string;
  readonly integrityKind: StudioStorageIntegrityKind;
  readonly limit: number;
  /** Parse (and, where the grammar has one, verify) an untrusted value. */
  readonly admit: (value: unknown) => Promise<T | null>;
  readonly canonical: (value: T) => string;
  readonly identify: (value: T) => Promise<StudioDigest>;
  /**
   * How long a row of this kind stays live, when the grammar has a retention
   * window at all. Present only for taste events today.
   *
   * Without this, a retained-but-expired row is invisible to every reader and
   * still occupies a slot against `limit`, so the store ends up simultaneously
   * full and empty: `recordTasteEvent` returns `quota-exceeded` forever while
   * `listTasteEvents` returns nothing. Expiry has to be enforced by the writer
   * that owns the cap, not only by the reader that filters.
   */
  readonly retentionMs?: number;
}
export interface StudioDurableEntryV1<T> { readonly digest: StudioDigest; readonly value: T; readonly createdAt: number; }
export type StudioDurableReadResultV1<T> = Readonly<{ status: 'loaded' | 'missing' | 'corrupt' | 'unavailable'; value: T | null; persistence: CreativeStudioPersistence }>;
export type StudioDurableListResultV1<T> = Readonly<{ status: 'listed' | 'unavailable'; entries: readonly StudioDurableEntryV1<T>[]; corruptCount: number; persistence: CreativeStudioPersistence }>;
export type StudioDurableDeleteResultV1 = Readonly<{ status: 'deleted' | 'missing' | 'unavailable'; persistence: CreativeStudioPersistence }>;

/**
 * The three durable grammars, each pinned to its store, its tag family and its
 * cap in one place. A provider path cannot reach these: nothing under
 * `automation/provider/**` or `studio/council/**` imports this module, and the
 * boundary test beside it fails if that ever changes.
 */
const BRAND_KIT_ASSET_V1: DurableAssetDescriptor<BrandKitV1> = Object.freeze({
  store: CREATIVE_STUDIO_BRAND_KITS_STORE,
  integrityKind: 'brand-kit',
  limit: CREATIVE_STUDIO_DURABLE_POLICY.maxBrandKits,
  admit: async (value: unknown) => parseBrandKitV1(value),
  canonical: canonicalBrandKitV1,
  identify: digestBrandKitV1,
});
const REFERENCE_ASSET_V1: DurableAssetDescriptor<ReferenceFactsV1> = Object.freeze({
  store: CREATIVE_STUDIO_REFERENCE_ASSETS_STORE,
  integrityKind: 'reference-asset',
  limit: CREATIVE_STUDIO_DURABLE_POLICY.maxReferenceAssets,
  admit: async (value: unknown) => parseReferenceFactsV1(value),
  canonical: canonicalReferenceFactsV1,
  identify: digestReferenceFactsV1,
});
const TASTE_ASSET_V1: DurableAssetDescriptor<TasteEventV1> = Object.freeze({
  store: CREATIVE_STUDIO_TASTE_STORE,
  integrityKind: 'taste-event',
  limit: CREATIVE_STUDIO_DURABLE_POLICY.maxTasteEvents,
  // A taste event carries its own digest, so admission verifies it rather than
  // trusting the field — the row key and the record must agree.
  admit: verifyTasteEventV1,
  canonical: canonicalTasteEventV1,
  identify: async (value: TasteEventV1) => value.eventDigest,
  retentionMs: TASTE_MEMORY_RETENTION_MS,
});

function durableRow(value: unknown): DurableAssetRow | null {
  const candidate = readExactDataRecord(value, { required: ['digest', 'canonical', 'createdAt', 'tag'] });
  return candidate && validKey(candidate.digest) && typeof candidate.canonical === 'string'
    && validTime(candidate.createdAt) && typeof candidate.tag === 'string' && DIGEST.test(candidate.tag)
    ? Object.freeze({ digest: candidate.digest, canonical: candidate.canonical, createdAt: candidate.createdAt, tag: candidate.tag })
    : null;
}

function validKey(value: unknown): value is StudioDigest { return typeof value === 'string' && DIGEST.test(value); }
function validIncarnation(value: unknown): value is StudioSessionIncarnation { return typeof value === 'string' && INCARNATION.test(value); }
function validTime(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0; }
function compositeKey(value: unknown, sessionKey: StudioDigest, digest: StudioDigest): [StudioDigest, StudioDigest] | null {
  const values = readDenseDataArray(value, 2);
  return values?.length === 2 && values[0] === sessionKey && values[1] === digest ? [sessionKey, digest] : null;
}
function row(value: unknown): SessionRow | null {
  const candidate = readExactDataRecord(value, { required: ['kind', 'sessionKey', 'incarnation', 'version', 'session', 'createdAt', 'updatedAt'] });
  const session = candidate && parseCreativeStudioSessionV1(candidate.session);
  return candidate && candidate.kind === 'creative-studio-session-row-v2' && validKey(candidate.sessionKey) && validIncarnation(candidate.incarnation) && typeof candidate.version === 'number' && Number.isSafeInteger(candidate.version) && candidate.version >= 1 && validTime(candidate.createdAt) && validTime(candidate.updatedAt) && session && session.phase !== 'published'
    ? Object.freeze({ kind: 'creative-studio-session-row-v2', sessionKey: candidate.sessionKey, incarnation: candidate.incarnation, version: candidate.version, session, createdAt: candidate.createdAt, updatedAt: candidate.updatedAt }) : null;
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
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'sessionIncarnation', 'generation', 'digest', 'canonical', 'board', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validIncarnation(candidate.sessionIncarnation) || !validTime(candidate.generation) || !validKey(candidate.digest) || typeof candidate.canonical !== 'string' || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt)) return null;
  try {
    const board = parseReferenceBoardV1(candidate.board);
    if (!board || canonicalCreativeStudioArtifactV1(board) !== candidate.canonical || canonicalCreativeStudioArtifactV1(JSON.parse(candidate.canonical) as unknown) !== candidate.canonical) return null;
    return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, sessionIncarnation: candidate.sessionIncarnation, generation: candidate.generation, digest: candidate.digest, canonical: candidate.canonical, board, createdAt: candidate.createdAt });
  } catch { return null; }
}
function storedPreviewRow(value: unknown): PreviewRow | null {
  const candidate = readExactDataRecord(value, { required: ['key', 'sessionKey', 'sessionIncarnation', 'generation', 'digest', 'artifactDigest', 'artifactCanonical', 'metadata', 'evidence', 'createdAt'] });
  if (!candidate || !validKey(candidate.sessionKey) || !validIncarnation(candidate.sessionIncarnation) || !validTime(candidate.generation) || !validKey(candidate.digest) || !validKey(candidate.artifactDigest) || typeof candidate.artifactCanonical !== 'string' || !compositeKey(candidate.key, candidate.sessionKey, candidate.digest) || !validTime(candidate.createdAt)) return null;
  const metadata = parseDesignCandidateArtifactV1(candidate.metadata);
  if (!metadata || metadata.previewDigest !== candidate.digest || canonicalCreativeStudioArtifactV1(metadata) !== candidate.artifactCanonical) return null;
  return Object.freeze({ key: [candidate.sessionKey, candidate.digest] as [StudioDigest, StudioDigest], sessionKey: candidate.sessionKey, sessionIncarnation: candidate.sessionIncarnation, generation: candidate.generation, digest: candidate.digest, artifactDigest: candidate.artifactDigest, artifactCanonical: candidate.artifactCanonical, metadata, evidence: candidate.evidence as StudioEvidencePackV1, createdAt: candidate.createdAt });
}
function terminal(session: CreativeStudioSessionV1): boolean {
  return session.phase === 'published' || session.phase === 'cancelled' || session.phase === 'failed';
}
function sameSource(left: CreativeStudioSessionV1['source'], right: CreativeStudioSessionV1['source']): boolean {
  return left.sourceDigest === right.sourceDigest && left.sourceRevision === right.sourceRevision;
}
function capabilityMatchesParent(binding: SessionCapabilityBinding, parent: SessionRow): boolean {
  return binding.sessionKey === parent.sessionKey && binding.incarnation === parent.incarnation && binding.version === parent.version && binding.sessionCanonical === canonicalCreativeStudioArtifactV1(parent.session);
}
function evidenceMatchesArtifact(evidence: StudioEvidencePackV1, artifactValue: DesignCandidateArtifactV1): boolean {
  const full = evidence.images[0];
  return full?.role === 'full' && evidence.candidateDigest === artifactValue.candidateDigest && evidence.materializationDigest === artifactValue.materializationDigest && evidence.previewDigest === artifactValue.previewDigest && evidence.sourceDigest === artifactValue.source.sourceDigest && evidence.sourceRevision === artifactValue.source.sourceRevision && full.width === artifactValue.previewWidth && full.height === artifactValue.previewHeight && full.byteLength === artifactValue.previewByteLength;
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
  try { return await digestCreativeStudioArtifactV1(stored.board) === digest ? stored : null; } catch { return null; }
}
async function verifiedStoredPreview(value: unknown, digest: StudioDigest, generation: number, incarnation: StudioSessionIncarnation): Promise<PreviewRow | null> {
  const stored = storedPreviewRow(value);
  if (!stored || stored.digest !== digest || stored.generation !== generation || stored.sessionIncarnation !== incarnation) return null;
  const metadata = parseDesignCandidateArtifactV1(stored.metadata);
  const evidence = await verifyStudioEvidencePackV1(stored.evidence);
  return metadata && evidence && await digestCreativeStudioArtifactV1(metadata) === stored.artifactDigest && evidenceMatchesArtifact(evidence, metadata) ? Object.freeze({ ...stored, metadata, evidence }) : null;
}
type ReadRelatedRow = (digest: StudioDigest) => Promise<unknown>;
async function candidateStoredForSession(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  digest: StudioDigest,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
): Promise<boolean> {
  if (!session.candidateDigests.includes(digest)) return false;
  const parsed = parseDesignCandidateSpecV1(await verifiedStoredArtifact(await readArtifact(digest), digest, session.generation, incarnation));
  return Boolean(parsed && parsed.briefDigest === session.briefDigest && sameSource(parsed.source, session.source) && await candidateDependenciesPersisted(session, incarnation, parsed, readArtifact, readReference));
}
async function candidateDependenciesPersisted(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  candidate: NonNullable<ReturnType<typeof parseDesignCandidateSpecV1>>,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
): Promise<boolean> {
  const brief = parseCreativeStudioBriefV1(await verifiedStoredArtifact(await readArtifact(candidate.briefDigest), candidate.briefDigest, session.generation, incarnation));
  const brand = candidate.brandPolicyDigest === null ? null : parseBrandPolicyV1(await verifiedStoredArtifact(await readArtifact(candidate.brandPolicyDigest), candidate.brandPolicyDigest, session.generation, incarnation));
  const direction = parseCreativeDirectionV1(await verifiedStoredArtifact(await readArtifact(candidate.directionDigest), candidate.directionDigest, session.generation, incarnation));
  const references = await verifiedStoredReference(await readReference(candidate.referenceBoardDigest), candidate.referenceBoardDigest, session.generation, incarnation);
  return Boolean(brief && (candidate.brandPolicyDigest === null || brand) && direction && references && direction.referenceDigests.every((digest) => references.board.references.some((reference) => reference.digest === digest)));
}
async function selectedDependenciesPersisted(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
  artifactRows: readonly unknown[],
  previewRows: readonly unknown[],
): Promise<boolean> {
  const digest = session.selectedCandidateDigest;
  if (!digest || !await candidateStoredForSession(session, incarnation, digest, readArtifact, readReference)) return false;
  const previews: PreviewRow[] = [];
  for (const value of previewRows) {
    const stored = storedPreviewRow(value);
    if (!stored) continue;
    const verified = await verifiedStoredPreview(value, stored.digest, session.generation, incarnation);
    const metadata = verified && parseDesignCandidateArtifactV1(verified.metadata);
    if (verified && metadata?.candidateDigest === digest && sameSource(metadata.source, session.source) && verified.evidence.briefDigest === session.briefDigest) previews.push(verified);
  }
  if (previews.length === 0) return false;
  for (const value of artifactRows) {
    const stored = storedArtifactRow(value);
    if (!stored || stored.generation !== session.generation || stored.sessionIncarnation !== incarnation) continue;
    const decision = parseStudioDecisionV1(await verifiedStoredArtifact(value, stored.digest, session.generation, incarnation));
    if (decision?.candidateDigest === digest && decision.accepted && previews.some((preview) => decision.materializationDigest === preview.metadata.materializationDigest && decision.previewDigest === preview.digest && decision.evidenceDigest === preview.evidence.digest)) return true;
  }
  return false;
}
async function evidencePreviewStoredForDecision(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  decision: NonNullable<ReturnType<typeof parseStudioDecisionV1>>,
  readPreview: ReadRelatedRow,
): Promise<boolean> {
  const preview = await verifiedStoredPreview(await readPreview(decision.previewDigest), decision.previewDigest, session.generation, incarnation);
    const metadata = preview && parseDesignCandidateArtifactV1(preview.metadata);
  return Boolean(preview && metadata && metadata.candidateDigest === decision.candidateDigest && metadata.materializationDigest === decision.materializationDigest && preview.evidence.digest === decision.evidenceDigest && preview.evidence.briefDigest === session.briefDigest && sameSource(metadata.source, session.source));
}
async function artifactMatchesSession(
  session: CreativeStudioSessionV1,
  incarnation: StudioSessionIncarnation,
  value: unknown,
  digest: StudioDigest,
  readArtifact: ReadRelatedRow,
  readReference: ReadRelatedRow,
  readPreview: ReadRelatedRow,
): Promise<boolean> {
  const brief = parseCreativeStudioBriefV1(value);
  if (brief) return digest === session.briefDigest;
  const candidate = parseDesignCandidateSpecV1(value);
  if (candidate) return session.candidateDigests.includes(digest) && candidate.briefDigest === session.briefDigest && sameSource(candidate.source, session.source) && await candidateDependenciesPersisted(session, incarnation, candidate, readArtifact, readReference);
  const critique = parseDesignCritiqueV1(value);
  if (critique) return candidateStoredForSession(session, incarnation, critique.candidateDigest, readArtifact, readReference);
  const decision = parseStudioDecisionV1(value);
  if (decision) return await candidateStoredForSession(session, incarnation, decision.candidateDigest, readArtifact, readReference) && await evidencePreviewStoredForDecision(session, incarnation, decision, readPreview);
  const receipt = parseStudioReceiptV1(value);
  if (receipt) {
    if (receipt.outcome === 'published' || receipt.briefDigest !== session.briefDigest || receipt.generation !== session.generation || !sameSource(receipt.source, session.source) || !await candidateStoredForSession(session, incarnation, receipt.candidateDigest, readArtifact, readReference)) return false;
    if ((receipt.outcome === 'selected' && (session.phase !== 'selected' || session.selectedCandidateDigest !== receipt.candidateDigest)) || (receipt.outcome === 'cancelled' && session.phase !== 'cancelled') || (receipt.outcome === 'failed' && session.phase !== 'failed')) return false;
    const decisionValue = parseStudioDecisionV1(await verifiedStoredArtifact(await readArtifact(receipt.decisionDigest), receipt.decisionDigest, session.generation, incarnation));
    const previewValue = await verifiedStoredPreview(await readPreview(receipt.previewDigest), receipt.previewDigest, session.generation, incarnation);
    const previewMetadata = previewValue ? parseDesignCandidateArtifactV1(previewValue.metadata) : null;
    return Boolean(decisionValue && decisionValue.candidateDigest === receipt.candidateDigest && decisionValue.materializationDigest === receipt.materializationDigest && decisionValue.previewDigest === receipt.previewDigest && decisionValue.evidenceDigest === receipt.evidenceDigest && decisionValue.accepted === (receipt.outcome === 'selected') && previewValue && previewValue.evidence.digest === receipt.evidenceDigest && previewValue.generation === session.generation && previewValue.sessionIncarnation === incarnation && previewValue.digest === receipt.previewDigest && previewMetadata && previewMetadata.candidateDigest === receipt.candidateDigest && previewMetadata.materializationDigest === receipt.materializationDigest && sameSource(previewMetadata.source, session.source));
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
      // Durable assets: digest-keyed and session-free, so they carry no
      // `bySessionKey` index and nothing here can delete them with a session.
      for (const name of [CREATIVE_STUDIO_BRAND_KITS_STORE, CREATIVE_STUDIO_REFERENCE_ASSETS_STORE, CREATIVE_STUDIO_TASTE_STORE]) {
        if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'digest' });
      }
    }, messages: { unavailable: 'IndexedDB is unavailable; Creative Studio is using ephemeral local memory.', openFailed: 'Failed to open Creative Studio storage.', blocked: 'Creative Studio storage upgrade is blocked.', timeout: 'Timed out opening Creative Studio storage.', transactionAborted: 'Creative Studio storage transaction aborted.', transactionFailed: 'Creative Studio storage transaction failed.' } });
  }
  private get now(): number { return (this.options.now ?? Date.now)(); }
  private createIncarnation(): StudioSessionIncarnation | null {
    if (!globalThis.crypto?.getRandomValues) return null;
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(16));
    return [...bytes].map((value) => value.toString(16).padStart(2, '0')).join('');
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
    this.sessionCapabilities.set(capability, Object.freeze({ sessionKey, incarnation: parent.incarnation, version: parent.version, sessionCanonical: canonicalCreativeStudioArtifactV1(parent.session) }));
    return capability;
  }
  async createSession(sessionKey: StudioDigest, session: unknown): Promise<StudioSaveResult> {
    const parsed = parseCreativeStudioSessionV1(session); if (!validKey(sessionKey) || !parsed || parsed.phase !== 'briefing' || parsed.selectedCandidateDigest !== null || parsed.publishedReceiptDigest !== null || parsed.candidateDigests.length !== 0) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const incarnation = this.createIncarnation(); if (!incarnation) return { status: 'failed', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const time = this.now; const candidate: SessionRow = Object.freeze({ kind: 'creative-studio-session-row-v2', sessionKey, incarnation, version: 1, session: parsed, createdAt: time, updatedAt: time });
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
      const parent = row(snapshot.parent); if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.session.generation !== parsed.generation) return false;
      const readArtifact: ReadRelatedRow = async (digest) => snapshot.artifacts.find((value) => storedArtifactRow(value)?.digest === digest);
      const readReference: ReadRelatedRow = async (digest) => snapshot.references.find((value) => storedReferenceRow(value)?.digest === digest);
      return selectedDependenciesPersisted(parsed, parent.incarnation, readArtifact, readReference, snapshot.artifacts, snapshot.previews);
    };
    const save = async (current: SessionRow | undefined): Promise<SessionRow | 'conflict' | 'invalid'> => {
      if (!binding || !current || current.incarnation !== expectedIncarnation) return 'invalid';
      if (current.version !== expectedVersion) return 'conflict';
      if (!capabilityMatchesParent(binding, current)) return 'invalid';
      if (current.session.source.sourceDigest !== parsed.source.sourceDigest || current.session.source.sourceRevision !== parsed.source.sourceRevision || current.session.briefDigest !== parsed.briefDigest || current.session.generation !== parsed.generation) return 'invalid';
      if (!await transitionCreativeStudioSessionV1(current.session, parsed.phase, { candidateDigests: parsed.candidateDigests, selectedCandidateDigest: parsed.selectedCandidateDigest, publishedReceiptDigest: parsed.publishedReceiptDigest })) return 'invalid';
      return Object.freeze({ ...current, version: current.version + 1, session: parsed, updatedAt: this.now });
    };
    const preflight = parsed.phase === 'selected' && !this.forceEphemeral ? await this.persistentSnapshot(sessionKey) : null;
    if (parsed.phase === 'selected' && !this.forceEphemeral && !preflight) return { status: this.lastFailure, persistence: 'persistent' };
    if (parsed.phase === 'selected' && preflight && !await validateSelection(preflight)) return { status: 'invalid', persistence: 'persistent' };
    const persistent = await this.persistent(async (tx) => { const store = tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE); const currentValue = preflight ? (await this.snapshotInTransaction(tx, sessionKey)) : await this.request(store.get(sessionKey)); if (preflight && (!currentValue || !sameSnapshot(preflight, currentValue as SessionStorageSnapshot))) return Object.freeze({ status: 'invalid' as const }); const current = row(preflight ? (currentValue as SessionStorageSnapshot).parent : currentValue); const next = await save(current ?? undefined); if (next === 'conflict' || next === 'invalid') return Object.freeze({ status: next }); await this.request(store.put(next)); return Object.freeze({ status: 'created' as const }); });
    if (persistent) { if (persistent.status === 'created') this.sessionCapabilities.set(capability, Object.freeze({ sessionKey, incarnation: expectedIncarnation!, version: expectedVersion + 1, sessionCanonical: canonicalCreativeStudioArtifactV1(parsed) })); return { ...persistent, persistence: 'persistent' }; }
    if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const ephemeralPreflight = this.ephemeralSnapshot(sessionKey); if (parsed.phase === 'selected' && !await validateSelection(ephemeralPreflight)) return { status: 'invalid', persistence: 'ephemeral' }; if (!sameSnapshot(ephemeralPreflight, this.ephemeralSnapshot(sessionKey))) return { status: 'conflict', persistence: 'ephemeral' }; const next = await save(this.ephemeralSessions.get(sessionKey)); if (next === 'conflict' || next === 'invalid') return { status: next, persistence: 'ephemeral' }; this.ephemeralSessions.set(sessionKey, next); this.sessionCapabilities.set(capability, Object.freeze({ sessionKey, incarnation: expectedIncarnation!, version: next.version, sessionCanonical: canonicalCreativeStudioArtifactV1(next.session) })); return { status: 'created', persistence: 'ephemeral' };
  }
  async saveArtifact(capability: StudioSessionWriteCapabilityV1, expectedGeneration: number, value: unknown): Promise<StudioSaveResult> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    const parsed = artifact(value); if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validIncarnation(expectedIncarnation) || !parsed) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed); const canonical = canonicalCreativeStudioArtifactV1(parsed); if (new TextEncoder().encode(canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytes) return { status: 'quota-exceeded', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const validate = async (snapshot: SessionStorageSnapshot): Promise<boolean> => { const parent = row(snapshot.parent); if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return false; return artifactMatchesSession(parent.session, parent.incarnation, parsed, digest, async (relatedDigest) => snapshot.artifacts.find((entry) => storedArtifactRow(entry)?.digest === relatedDigest), async (relatedDigest) => snapshot.references.find((entry) => storedReferenceRow(entry)?.digest === relatedDigest), async (relatedDigest) => snapshot.previews.find((entry) => storedPreviewRow(entry)?.digest === relatedDigest)); };
    const preflight = !this.forceEphemeral ? await this.persistentSnapshot(sessionKey) : null;
    if (!this.forceEphemeral && !preflight) return { status: this.lastFailure, persistence: 'persistent' };
    if (preflight && !await validate(preflight)) return { status: 'invalid', persistence: 'persistent' };
    const persistent = await this.persistent(async (tx) => { const currentSnapshot = await this.snapshotInTransaction(tx, sessionKey); if (!currentSnapshot || !preflight || !sameSnapshot(preflight, currentSnapshot)) return 'invalid' as const; const stored = row(currentSnapshot.parent); if (!binding || !stored || !capabilityMatchesParent(binding, stored) || stored.session.generation !== expectedGeneration || stored.incarnation !== expectedIncarnation) return 'invalid' as const; const store = tx.objectStore(CREATIVE_STUDIO_ARTIFACTS_STORE); const candidate: ArtifactRow = Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest, canonical, createdAt: this.now }); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = storedArtifactRow(existing); return prior?.generation === expectedGeneration && prior.sessionIncarnation === expectedIncarnation && prior.canonical === candidate.canonical ? 'existing' as const : 'conflict' as const; } const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts + 1); if (!all) return 'invalid' as const; const storedRows = all.map(storedArtifactRow); if (storedRows.some((item) => item === null)) return 'invalid' as const; const totalBytes = storedRows.reduce((sum, item) => sum + new TextEncoder().encode(item!.canonical).byteLength, 0); if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifacts || currentSnapshot.artifacts.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactsPerSession || totalBytes + new TextEncoder().encode(candidate.canonical).byteLength > CREATIVE_STUDIO_STORAGE_POLICY.maxArtifactCanonicalBytesTotal) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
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
    if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validIncarnation(expectedIncarnation) || !parsed || parsed.references.some((reference) => !inspectPortableStringSafety(reference.summary, 256).safe)) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const digest = await digestCreativeStudioArtifactV1(parsed); const canonical = canonicalCreativeStudioArtifactV1(parsed);
    const makeCandidate = (): ReferenceRow => Object.freeze({ key: [sessionKey, digest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest, canonical, board: parsed, createdAt: this.now });
    const persistent = await this.persistent(async (tx) => {
      const parent = row(await this.request(tx.objectStore(CREATIVE_STUDIO_SESSIONS_STORE).get(sessionKey)));
      if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return 'invalid' as const;
      const candidate = makeCandidate(); const store = tx.objectStore(CREATIVE_STUDIO_REFERENCES_STORE); const existing = await this.request(store.get(candidate.key));
      if (existing !== undefined) { const prior = await verifiedStoredReference(existing, digest, expectedGeneration, expectedIncarnation); return prior?.canonical === canonical ? 'existing' as const : 'conflict' as const; }
      const all = readDenseDataArray(await this.request(store.getAll(undefined, CREATIVE_STUDIO_STORAGE_POLICY.maxReferences + 1)), CREATIVE_STUDIO_STORAGE_POLICY.maxReferences + 1); if (!all) return 'invalid' as const; const rows = all.map(storedReferenceRow); if (rows.some((value) => value === null)) return 'invalid' as const;
      const globalReferences = rows.reduce((sum, value) => sum + value!.board.references.length, 0); const sessionReferences = rows.filter((value) => value!.sessionKey === sessionKey).reduce((sum, value) => sum + value!.board.references.length, 0);
      if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || await this.request(store.index('bySessionKey').count(sessionKey)) >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || globalReferences + parsed.references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || sessionReferences + parsed.references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession) return 'quota-exceeded' as const;
      await this.request(store.add(candidate));
      return 'created' as const;
    });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const parent = this.ephemeralSessions.get(sessionKey); if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return { status: 'invalid', persistence: 'ephemeral' };
    const candidate = makeCandidate(); const key = this.key(sessionKey, digest), existing = this.ephemeralReferences.get(key);
    if (existing) return { status: existing.generation === expectedGeneration && existing.sessionIncarnation === expectedIncarnation && existing.canonical === canonical ? 'existing' : 'conflict', persistence: 'ephemeral' };
    const globalReferences = [...this.ephemeralReferences.values()].reduce((sum, value) => sum + value.board.references.length, 0); const sessionReferences = [...this.ephemeralReferences.values()].filter((value) => value.sessionKey === sessionKey).reduce((sum, value) => sum + value.board.references.length, 0);
    if (this.ephemeralReferences.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || [...this.ephemeralReferences.values()].filter((item) => item.sessionKey === sessionKey).length >= CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession || globalReferences + parsed.references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferences || sessionReferences + parsed.references.length > CREATIVE_STUDIO_STORAGE_POLICY.maxReferencesPerSession) return { status: 'quota-exceeded', persistence: 'ephemeral' };
    this.ephemeralReferences.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
  }
  async savePreviewMetadata(capability: StudioSessionWriteCapabilityV1, expectedGeneration: number, value: unknown, evidenceValue: unknown): Promise<StudioSaveResult> {
    const binding = this.capabilityBinding(capability); const sessionKey = binding?.sessionKey; const expectedIncarnation = binding?.incarnation;
    const [parsed, evidence] = await Promise.all([Promise.resolve(parseDesignCandidateArtifactV1(value)), verifyStudioEvidencePackV1(evidenceValue)]); if (!validKey(sessionKey) || !validTime(expectedGeneration) || !validIncarnation(expectedIncarnation) || !parsed || !evidence || !evidenceMatchesArtifact(evidence, parsed)) return { status: 'invalid', persistence: this.forceEphemeral ? 'ephemeral' : 'persistent' };
    const artifactCanonical = canonicalCreativeStudioArtifactV1(parsed); const artifactDigest = await digestCreativeStudioArtifactV1(parsed);
    const validate = async (snapshot: SessionStorageSnapshot): Promise<boolean> => { const parent = row(snapshot.parent); if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation || !sameSource(parsed.source, parent.session.source) || evidence.sourceDigest !== parent.session.source.sourceDigest || evidence.sourceRevision !== parent.session.source.sourceRevision || evidence.briefDigest !== parent.session.briefDigest || evidence.candidateDigest !== parsed.candidateDigest || evidence.materializationDigest !== parsed.materializationDigest || evidence.previewDigest !== parsed.previewDigest) return false; const candidate = parseDesignCandidateSpecV1(await verifiedStoredArtifact(await Promise.resolve(snapshot.artifacts.find((entry) => storedArtifactRow(entry)?.digest === parsed.candidateDigest)), parsed.candidateDigest, expectedGeneration, expectedIncarnation)); if (!candidate || evidence.brandDigest !== candidate.brandPolicyDigest || evidence.referenceDigest !== candidate.referenceBoardDigest || evidence.directionDigest !== candidate.directionDigest) return false; return candidateStoredForSession(parent.session, parent.incarnation, parsed.candidateDigest, async (digest) => snapshot.artifacts.find((entry) => storedArtifactRow(entry)?.digest === digest), async (digest) => snapshot.references.find((entry) => storedReferenceRow(entry)?.digest === digest)); };
    const preflight = !this.forceEphemeral ? await this.persistentSnapshot(sessionKey) : null;
    if (!this.forceEphemeral && !preflight) return { status: this.lastFailure, persistence: 'persistent' };
    if (preflight && !await validate(preflight)) return { status: 'invalid', persistence: 'persistent' };
    const persistent = await this.persistent(async (tx) => { const currentSnapshot = await this.snapshotInTransaction(tx, sessionKey); if (!currentSnapshot || !preflight || !sameSnapshot(preflight, currentSnapshot)) return 'invalid' as const; const parent = row(currentSnapshot.parent); if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.session.generation !== expectedGeneration || parent.incarnation !== expectedIncarnation) return 'invalid' as const; const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest: parsed.previewDigest, artifactDigest, artifactCanonical, metadata: parsed, evidence, createdAt: this.now }); const store = tx.objectStore(CREATIVE_STUDIO_PREVIEWS_STORE); const existing = await this.request(store.get(candidate.key)); if (existing !== undefined) { const prior = await verifiedStoredPreview(existing, parsed.previewDigest, expectedGeneration, expectedIncarnation); return prior?.artifactDigest === artifactDigest && prior.artifactCanonical === artifactCanonical && prior.evidence.digest === evidence.digest ? 'existing' as const : 'conflict' as const; } if (await this.request(store.count()) >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || currentSnapshot.previews.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return 'quota-exceeded' as const; await this.request(store.add(candidate)); return 'created' as const; });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: this.lastFailure, persistence: 'persistent' };
    const ephemeralPreflight = this.ephemeralSnapshot(sessionKey); if (!await validate(ephemeralPreflight) || !sameSnapshot(ephemeralPreflight, this.ephemeralSnapshot(sessionKey))) return { status: 'invalid', persistence: 'ephemeral' }; const candidate: PreviewRow = Object.freeze({ key: [sessionKey, parsed.previewDigest] as [StudioDigest, StudioDigest], sessionKey, sessionIncarnation: expectedIncarnation, generation: expectedGeneration, digest: parsed.previewDigest, artifactDigest, artifactCanonical, metadata: parsed, evidence, createdAt: this.now }); const key = this.key(sessionKey, parsed.previewDigest), existing = this.ephemeralPreviews.get(key); if (existing) return { status: existing.generation === expectedGeneration && existing.sessionIncarnation === expectedIncarnation && existing.artifactDigest === artifactDigest && existing.artifactCanonical === artifactCanonical && existing.evidence.digest === evidence.digest ? 'existing' : 'conflict', persistence: 'ephemeral' }; if (this.ephemeralPreviews.size >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviews || ephemeralPreflight.previews.length >= CREATIVE_STUDIO_STORAGE_POLICY.maxPreviewsPerSession) return { status: 'quota-exceeded', persistence: 'ephemeral' }; this.ephemeralPreviews.set(key, candidate); return { status: 'created', persistence: 'ephemeral' };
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
      const rawParent = await this.request(sessions.get(sessionKey));
      if (rawParent === undefined) return 'missing' as const;
      const parent = row(rawParent);
      if (!binding || !parent || !capabilityMatchesParent(binding, parent) || parent.incarnation !== expectedIncarnation) return 'invalid' as const;
      await Promise.all([this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_ARTIFACTS_STORE, sessionKey), this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_REFERENCES_STORE, sessionKey), this.deleteRelatedByCursor(tx, CREATIVE_STUDIO_PREVIEWS_STORE, sessionKey)]);
      await this.request(sessions.delete(sessionKey));
      return 'deleted' as const;
    });
    if (persistent) return { status: persistent, persistence: 'persistent' }; if (!this.forceEphemeral) return { status: 'unavailable', persistence: 'persistent' }; const parent = this.ephemeralSessions.get(sessionKey); if (parent && (!binding || !capabilityMatchesParent(binding, parent) || parent.incarnation !== expectedIncarnation)) return { status: 'invalid', persistence: 'ephemeral' }; const existed = this.ephemeralSessions.delete(sessionKey); for (const map of [this.ephemeralArtifacts, this.ephemeralReferences, this.ephemeralPreviews]) for (const [key, value] of map) if (value.sessionKey === sessionKey) map.delete(key); return { status: existed ? 'deleted' : 'missing', persistence: 'ephemeral' };
  }
  /**
   * Durable assets (ADR 0042). One helper set backs all three stores: three
   * hand-copied transaction bodies in this file is how the session paths got
   * as long as they are, and the asset paths have no per-kind policy to justify
   * it — the ONLY differences are the store, the grammar, and the cap.
   *
   * These deliberately take no session write capability. A brand is not owned
   * by a session and must survive one being deleted, so binding it to a
   * capability would tie a durable asset's lifetime to a transient one.
   */
  private integrityValue: StudioStorageIntegrity | null = null;
  private readonly ephemeralDurable = new Map<string, DurableAssetRow>();
  private integrityPort(): StudioStorageIntegrity {
    this.integrityValue ??= this.options.integrity ?? createStudioStorageIntegrity({
      databaseName: this.options.databaseName ?? CREATIVE_STUDIO_DB_NAME,
      indexedDb: this.options.indexedDb,
    });
    return this.integrityValue;
  }
  private async durableTransact<T>(store: string, mode: IDBTransactionMode, work: (tx: IDBTransaction) => Promise<T>): Promise<T | null> {
    if (this.forceEphemeral) return null;
    try { return await this.envelope.transact(store, mode, work); }
    catch (error) { this.lastFailure = error instanceof DOMException && error.name === 'QuotaExceededError' ? 'quota-exceeded' : 'unavailable'; return null; }
  }
  /** A row is only real when its tag, its canonical form, and its digest agree. */
  private async durableVerify<T>(descriptor: DurableAssetDescriptor<T>, row: DurableAssetRow): Promise<T | null> {
    const statement = { digest: row.digest, canonical: row.canonical, createdAt: row.createdAt };
    if (!await this.integrityPort().verify(descriptor.integrityKind, statement, row.tag)) return null;
    try {
      const parsed = await descriptor.admit(JSON.parse(row.canonical) as unknown);
      return parsed && descriptor.canonical(parsed) === row.canonical && await descriptor.identify(parsed) === row.digest
        ? parsed : null;
    } catch { return null; }
  }
  private durableKey<T>(descriptor: DurableAssetDescriptor<T>, digest: StudioDigest): string { return `${descriptor.store}:${digest}`; }
  private async durableSave<T>(descriptor: DurableAssetDescriptor<T>, value: unknown): Promise<StudioSaveResult> {
    const persistence: CreativeStudioPersistence = this.forceEphemeral ? 'ephemeral' : 'persistent';
    const admitted = await descriptor.admit(value);
    if (!admitted) return { status: 'invalid', persistence };
    let canonical: string;
    let digest: StudioDigest;
    try { canonical = descriptor.canonical(admitted); digest = await descriptor.identify(admitted); }
    catch { return { status: 'invalid', persistence }; }
    const createdAt = this.now;
    if (!validKey(digest) || !validTime(createdAt)) return { status: 'invalid', persistence };
    const tag = await this.integrityPort().sign(descriptor.integrityKind, { digest, canonical, createdAt });
    // No tag, no row. An untagged row would read back corrupt forever, so
    // writing one would turn a missing primitive into silent data loss.
    if (!tag) return { status: 'failed', persistence };
    const candidate: DurableAssetRow = Object.freeze({ digest, canonical, createdAt, tag });
    // A digest-keyed store makes a same-digest hit the same asset; anything
    // else sitting on that key is a conflict, never something to overwrite.
    //
    // This runs in a PREFLIGHT rather than inside the write transaction, and
    // that placement is load-bearing: verifying a tag awaits WebCrypto, which
    // settles in a later task, and an IndexedDB transaction deactivates the
    // moment control leaves it without a pending request. The session paths
    // above solve the same problem the same way — preflight asynchronously,
    // then re-read inside the transaction and compare synchronously.
    const settle = async (existing: unknown): Promise<'existing' | 'conflict' | null> => {
      if (existing === undefined) return null;
      const prior = durableRow(existing);
      return prior && prior.canonical === canonical && await this.durableVerify(descriptor, prior) ? 'existing' : 'conflict';
    };
    const preflight = this.forceEphemeral
      ? { value: this.ephemeralDurable.get(this.durableKey(descriptor, digest)) as unknown }
      : await this.durableTransact(descriptor.store, 'readonly', async (tx) => ({ value: await this.request(tx.objectStore(descriptor.store).get(digest)) as unknown }));
    if (!preflight) return { status: this.lastFailure, persistence: 'persistent' };
    const settled = await settle(preflight.value);
    if (settled) return { status: settled, persistence };
    if (!this.forceEphemeral) {
      const persistent = await this.durableTransact(descriptor.store, 'readwrite', async (tx) => {
        const store = tx.objectStore(descriptor.store);
        // Re-read and compare structurally: the preflight decided this key was
        // free, and anything that arrived since is another writer's row.
        if (JSON.stringify(await this.request(store.get(digest)) ?? null) !== JSON.stringify(preflight.value ?? null)) return 'conflict' as const;
        // Expired rows are dropped before the cap is measured. This is NOT the
        // eviction the next comment refuses: an expired row is already invisible
        // to every reader, so removing it frees a slot that was holding nothing.
        // Pruning here, in the same transaction that counts, is what keeps the
        // store from being full and empty at the same time.
        await this.durablePruneExpired(descriptor, store, createdAt);
        // Refused, not evicted: an asset a person typed is never dropped to
        // make room for another one.
        if (await this.request(store.count()) >= descriptor.limit) return 'quota-exceeded' as const;
        await this.request(store.add(candidate));
        return 'created' as const;
      });
      return persistent ? { status: persistent, persistence: 'persistent' } : { status: this.lastFailure, persistence: 'persistent' };
    }
    this.durablePruneExpiredEphemeral(descriptor, createdAt);
    if (this.durableEphemeralRows(descriptor).length >= descriptor.limit) return { status: 'quota-exceeded', persistence: 'ephemeral' };
    this.ephemeralDurable.set(this.durableKey(descriptor, digest), candidate);
    return { status: 'created', persistence: 'ephemeral' };
  }
  /**
   * True when this row is past the window its grammar promised. Computed from
   * `createdAt` plus the descriptor's constant rather than read out of the
   * record, so pruning stays synchronous IndexedDB work: awaiting a parse (or
   * WebCrypto) here would let the transaction deactivate mid-prune.
   */
  private durableExpired<T>(descriptor: DurableAssetDescriptor<T>, row: DurableAssetRow, now: number): boolean {
    return descriptor.retentionMs !== undefined && row.createdAt + descriptor.retentionMs <= now;
  }
  private async durablePruneExpired<T>(descriptor: DurableAssetDescriptor<T>, store: IDBObjectStore, now: number): Promise<void> {
    if (descriptor.retentionMs === undefined) return;
    const raw = await this.request(store.getAll()) as unknown;
    const values = readDenseDataArray(raw, descriptor.limit);
    if (!values) return;
    for (const value of values) {
      const row = durableRow(value);
      if (row && this.durableExpired(descriptor, row, now)) await this.request(store.delete(row.digest));
    }
  }
  private durablePruneExpiredEphemeral<T>(descriptor: DurableAssetDescriptor<T>, now: number): void {
    if (descriptor.retentionMs === undefined) return;
    const prefix = `${descriptor.store}:`;
    for (const [key, row] of [...this.ephemeralDurable.entries()]) {
      if (key.startsWith(prefix) && this.durableExpired(descriptor, row, now)) this.ephemeralDurable.delete(key);
    }
  }
  private durableEphemeralRows<T>(descriptor: DurableAssetDescriptor<T>): readonly DurableAssetRow[] {
    const prefix = `${descriptor.store}:`;
    return [...this.ephemeralDurable.entries()].filter(([key]) => key.startsWith(prefix)).map(([, row]) => row);
  }
  private async durableLoad<T>(descriptor: DurableAssetDescriptor<T>, digest: StudioDigest): Promise<StudioDurableReadResultV1<T>> {
    const persistence: CreativeStudioPersistence = this.forceEphemeral ? 'ephemeral' : 'persistent';
    if (!validKey(digest)) return { status: 'missing', value: null, persistence };
    const decode = async (value: unknown): Promise<StudioDurableReadResultV1<T>> => {
      if (value === undefined) return { status: 'missing', value: null, persistence };
      const row = durableRow(value);
      if (!row || row.digest !== digest) return { status: 'corrupt', value: null, persistence };
      const verified = await this.durableVerify(descriptor, row);
      return verified ? { status: 'loaded', value: verified, persistence } : { status: 'corrupt', value: null, persistence };
    };
    if (this.forceEphemeral) return decode(this.ephemeralDurable.get(this.durableKey(descriptor, digest)));
    try {
      const value = await this.envelope.transact(descriptor.store, 'readonly', async (tx) => this.request(tx.objectStore(descriptor.store).get(digest)));
      return decode(value);
    } catch { return { status: 'unavailable', value: null, persistence: 'persistent' }; }
  }
  private async durableList<T>(descriptor: DurableAssetDescriptor<T>): Promise<StudioDurableListResultV1<T>> {
    const collect = async (values: readonly unknown[], persistence: CreativeStudioPersistence): Promise<StudioDurableListResultV1<T>> => {
      const entries: StudioDurableEntryV1<T>[] = [];
      let corruptCount = 0;
      for (const value of values) {
        const row = durableRow(value);
        // An expired row is neither live nor corrupt — it is simply over. It is
        // skipped without inflating `corruptCount`, which exists to report
        // tampering and would otherwise cry wolf every time a window lapsed.
        if (row && this.durableExpired(descriptor, row, this.now)) continue;
        const verified = row && await this.durableVerify(descriptor, row);
        if (row && verified) entries.push(Object.freeze({ digest: row.digest, value: verified, createdAt: row.createdAt }));
        else corruptCount += 1;
      }
      // Newest first, digest-ordered on a tie: a listing must not depend on
      // insertion order, which IndexedDB does not promise across profiles.
      entries.sort((left, right) => right.createdAt - left.createdAt || left.digest.localeCompare(right.digest));
      return Object.freeze({ status: 'listed', entries: Object.freeze(entries), corruptCount, persistence });
    };
    if (this.forceEphemeral) return collect(this.durableEphemeralRows(descriptor), 'ephemeral');
    try {
      const raw = await this.envelope.transact(descriptor.store, 'readonly', async (tx) => this.request(tx.objectStore(descriptor.store).getAll(undefined, descriptor.limit)));
      const values = readDenseDataArray(raw, descriptor.limit);
      if (!values) throw new Error('Invalid Creative Studio durable asset listing.');
      return collect(values, 'persistent');
    } catch { return Object.freeze({ status: 'unavailable', entries: Object.freeze([]), corruptCount: 0, persistence: 'persistent' }); }
  }
  private async durableDelete<T>(descriptor: DurableAssetDescriptor<T>, digest: StudioDigest): Promise<StudioDurableDeleteResultV1> {
    const persistence: CreativeStudioPersistence = this.forceEphemeral ? 'ephemeral' : 'persistent';
    if (!validKey(digest)) return { status: 'missing', persistence };
    if (this.forceEphemeral) return { status: this.ephemeralDurable.delete(this.durableKey(descriptor, digest)) ? 'deleted' : 'missing', persistence };
    // A corrupt row must still be deletable, so deletion asks only whether the
    // key exists — a person clearing a broken asset is the point.
    const result = await this.durableTransact(descriptor.store, 'readwrite', async (tx) => {
      const store = tx.objectStore(descriptor.store);
      if (await this.request(store.get(digest)) === undefined) return 'missing' as const;
      await this.request(store.delete(digest));
      return 'deleted' as const;
    });
    return result ? { status: result, persistence: 'persistent' } : { status: 'unavailable', persistence: 'persistent' };
  }
  private async durableClear<T>(descriptor: DurableAssetDescriptor<T>): Promise<StudioDurableDeleteResultV1> {
    if (this.forceEphemeral) {
      const rows = this.durableEphemeralRows(descriptor);
      for (const row of rows) this.ephemeralDurable.delete(this.durableKey(descriptor, row.digest));
      return { status: rows.length > 0 ? 'deleted' : 'missing', persistence: 'ephemeral' };
    }
    const result = await this.durableTransact(descriptor.store, 'readwrite', async (tx) => {
      const store = tx.objectStore(descriptor.store);
      const count = await this.request(store.count());
      await this.request(store.clear());
      return count > 0 ? 'deleted' as const : 'missing' as const;
    });
    return result ? { status: result, persistence: 'persistent' } : { status: 'unavailable', persistence: 'persistent' };
  }

  saveBrandKit(value: unknown): Promise<StudioSaveResult> { return this.durableSave(BRAND_KIT_ASSET_V1, value); }
  loadBrandKit(digest: StudioDigest): Promise<StudioDurableReadResultV1<BrandKitV1>> { return this.durableLoad(BRAND_KIT_ASSET_V1, digest); }
  listBrandKits(): Promise<StudioDurableListResultV1<BrandKitV1>> { return this.durableList(BRAND_KIT_ASSET_V1); }
  deleteBrandKit(digest: StudioDigest): Promise<StudioDurableDeleteResultV1> { return this.durableDelete(BRAND_KIT_ASSET_V1, digest); }
  saveReferenceFacts(value: unknown): Promise<StudioSaveResult> { return this.durableSave(REFERENCE_ASSET_V1, value); }
  loadReferenceFacts(digest: StudioDigest): Promise<StudioDurableReadResultV1<ReferenceFactsV1>> { return this.durableLoad(REFERENCE_ASSET_V1, digest); }
  listReferenceBoard(): Promise<StudioDurableListResultV1<ReferenceFactsV1>> { return this.durableList(REFERENCE_ASSET_V1); }
  deleteReferenceFacts(digest: StudioDigest): Promise<StudioDurableDeleteResultV1> { return this.durableDelete(REFERENCE_ASSET_V1, digest); }
  recordTasteEvent(value: unknown): Promise<StudioSaveResult> { return this.durableSave(TASTE_ASSET_V1, value); }
  listTasteEvents(): Promise<StudioDurableListResultV1<TasteEventV1>> { return this.durableList(TASTE_ASSET_V1); }
  deleteTasteEvent(digest: StudioDigest): Promise<StudioDurableDeleteResultV1> { return this.durableDelete(TASTE_ASSET_V1, digest); }
  clearTasteMemory(): Promise<StudioDurableDeleteResultV1> { return this.durableClear(TASTE_ASSET_V1); }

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
